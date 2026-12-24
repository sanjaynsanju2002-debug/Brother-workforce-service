from hashlib import sha256
from pathlib import Path

# Supplied website assets from PR 17. Never replace an existing database logo.
ASSETS = {
    "SSB Technologies": ("ssbt.png", "image/png", "e9a5f6dcfae436e1dcb69b830e8ce83c9e1f9786909a6c6e43b86cb4c9e22414"),
    "Dhatu Organics & Naturals": ("dhatu.jpg", "image/jpeg", "674685d3d9ef15d467898a9740ca1ba149ee01c9bb173ac59c379a21b357bf3b"),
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
