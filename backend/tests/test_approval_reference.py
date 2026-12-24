from fastapi import HTTPException
import pytest
from routers.clients import create_client, ClientCreate, PublicClient, Client


@pytest.mark.asyncio
async def test_require_approval_for_outcome_and_hide_reference():
    with pytest.raises(HTTPException) as error:
        await create_client(ClientCreate(name="Example", outcome="Sample result"))
    assert error.value.status_code == 422
    row = Client(name="Example", outcome="Approved", approval_reference="private")
    public = PublicClient(**row.model_dump()).model_dump()
    assert public["outcome"] == "Approved" and "approval_reference" not in public
