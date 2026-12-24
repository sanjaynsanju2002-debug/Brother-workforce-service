from hashlib import sha256
from pathlib import Path

# Supplied website assets from PR 17. Never replace an existing database logo.
ASSETS = {
    "SSB Technologies": (
        "ssbt.png",
        "image/png",
        "e9a5f6dcfae436e1dcb69b830e8ce83c9e1f9786909a6c6e43b86cb4c9e22414",
    ),
    "Dhatu Organics & Naturals": (
        "dhatu.jpg",
        "image/jpeg",
        "674685d3d9ef15d467898a9740ca1ba149ee01c9bb173ac59c379a21b357bf3b",
    ),
}


def supplements(data):
    directory = Path(__file__).resolve().parents[2] / "frontend/public/client-logos"
    existing = {r["client_id"] for r in data["client_logos"]}
    for name, (filename, media, digest) in ASSETS.items():
        clients = [r for r in data["clients"] if r.get("name") == name]
        if len(clients) != 1:
            continue
        client = clients[0]
        if not client.get("logo_filename") or client["id"] in existing:
            continue
        content = (directory / filename).read_bytes()
        if sha256(content).hexdigest() != digest:
            raise ValueError("Unexpected logo bytes")
        yield dict(client_id=client["id"], content_type=media, data=content)


async def bundled_logo(db, client):
    if client.get("name") not in ASSETS or not client.get("logo_filename"):
        return None
    matches = await db.clients.find({"name": client["name"]}, {"id": 1}).to_list(2)
    if len(matches) != 1 or matches[0]["id"] != client["id"]:
        return None
    try:
        return next(supplements({"clients": [client], "client_logos": []}), None)
    except (OSError, ValueError):
        return None


# Scope the repair to the two verified legacy client ID + filename pairs.
LEGACY = {
    "SSB Technologies": "c786fb2b4a191cc641e4b381bc35b08c3d43a4b563195185c86696cf6861459c",
    "Dhatu Organics & Naturals": "f544861514e5ac660ca1c9010782e73e7ba9a163ba54eda664ad3b561195f213",
}


async def preserve_logos(db):
    from routers.backups import legacy_logo

    inserted = 0
    for name, fingerprint in LEGACY.items():
        candidates = await db.clients.find({"name": name}).to_list(2)
        if len(candidates) != 1:
            continue
        client = candidates[0]
        filename = client.get("logo_filename")
        if (
            not filename
            or sha256(f"{client['id']}|{filename}".encode()).hexdigest() != fingerprint
        ):
            continue
        query = {"client_id": client["id"]}
        if await db.client_logos.find_one(query) or legacy_logo(client):
            continue
        row = await bundled_logo(db, client)
        if row and await db.clients.find_one(
            {"id": client["id"], "name": name, "logo_filename": filename}
        ):
            result = await db.client_logos.update_one(
                query, {"$setOnInsert": row}, upsert=True
            )
            if result.upserted_id is not None:
                if (await db.client_logos.find_one(query))["data"] != row["data"]:
                    raise ValueError("Logo readback failed")
                inserted += 1
    return inserted


async def logo_coverage(db):
    expected = {
        c["id"]
        async for c in db.clients.find({}, {"id": 1, "logo_filename": 1})
        if c.get("logo_filename")
    }
    saved = {
        c["client_id"]
        async for c in db.client_logos.find({"client_id": {"$in": list(expected)}})
        if c.get("data") and c.get("content_type")
    }
    return {"required": len(expected), "stored": len(saved)}
