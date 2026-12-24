"""Pre-scaffolded pytest fixtures for the FastAPI backend.

Tests hit the live uvicorn process managed by supervisor (not an in-process ASGI app), so
the app under test is the same one the frontend and Playwright see. Do NOT re-create this
file — add app-specific fixtures below the marker at the bottom.
"""

import os

import httpx
import pytest
import pytest_asyncio

BACKEND_URL = os.environ.get("BACKEND_URL", "http://localhost:8001")
API_URL = f"{BACKEND_URL}/api"


def api_url(path: str = "") -> str:
    """Absolute URL for an /api route: api_url("/status") -> http://localhost:8001/api/status."""
    return f"{API_URL}{path}"


@pytest.fixture(scope="session")
def backend_url() -> str:
    return BACKEND_URL


@pytest.fixture
def client():
    """Sync httpx client rooted at /api — the default for endpoint tests.

    Example:
        def test_status(client):
            assert client.get("/status").status_code == 200
    """
    with httpx.Client(base_url=API_URL, timeout=30.0) as c:
        yield c


@pytest_asyncio.fixture
async def aclient():
    """Async variant, for tests that also await motor/backend helpers directly."""
    async with httpx.AsyncClient(base_url=API_URL, timeout=30.0) as c:
        yield c


# --- app-specific fixtures below this line ---


@pytest.fixture(autouse=True)
def fake_collection_retention(monkeypatch):
    """Adapt the in-memory API test stores to the transaction interface."""
    from lib import recycle
    from motor.motor_asyncio import AsyncIOMotorDatabase
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    original = recycle.remove

    async def remove(store, name, selector):
        if isinstance(store, AsyncIOMotorDatabase):
            return await original(store, name, selector)
        collection = getattr(store, name)

        async def pop(query, session):
            row = await collection.find_one(query)
            result = await collection.delete_one(query)
            return row if result.deleted_count else None

        class Session:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                pass

            async def with_transaction(self, operation):
                return await operation(self)

        archive = AsyncMock()
        adapter = SimpleNamespace(client=SimpleNamespace(start_session=AsyncMock(return_value=Session())),
                                  recycle=archive)
        setattr(adapter, name, SimpleNamespace(find_one_and_delete=pop))
        result = await original(adapter, name, selector)
        if result.deleted_count:
            archive.insert_one.assert_awaited_once()
            assert archive.insert_one.await_args.args[0]["kind"] == name
        else:
            archive.insert_one.assert_not_awaited()
        return result

    monkeypatch.setattr(recycle, "remove", remove)
