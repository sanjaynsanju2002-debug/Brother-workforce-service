"""Restore a dated R2 archive only via a private local MongoDB Unix socket."""
import asyncio
import io
import os
import sys
from datetime import date
from hashlib import sha256
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

# Supplied website assets from PR 17. Never replace an existing database logo.
ASSETS = {
    "SSB Technologies": ("ssbt.png", "image/png", "e9a5f6dcfae436e1dcb69b830e8ce83c9e1f9786909a6c6e43b86cb4c9e22414"),
    "Dhatu Organics & Naturals": ("dhatu.jpg", "image/jpeg", "674685d3d9ef15d467898a9740ca1ba149ee01c9bb173ac59c379a21b357bf3b"),
}


def supplements(data):
    directory = Path(__file__).resolve().parents[2] / "frontend/public/client-logos"
    existing = {r["client_id"] for r in data["client_logos"]}
    for name, (filename, media, digest) in ASSETS.items():
        clients = [r for r in data["clients"] if r["name"] == name]
        if len(clients) != 1:
            continue
        client = clients[0]
        if not client.get("logo_filename") or client["id"] in existing:
            continue
        content = (directory / filename).read_bytes()
        if sha256(content).hexdigest() != digest:
            raise ValueError("Unexpected logo bytes")
        yield dict(client_id=client["id"], content_type=media, data=content)


async def restore(day, socket, destination):
    path = Path(socket).resolve(strict=True)
    if not path.is_socket() or path.parent.stat().st_mode & 0o077:
        raise ValueError("Private socket required")
    os.environ.update(MONGO_URL="mongodb://" + quote(str(path), safe="") + "/?directConnection=true",
                      DB_NAME="bws_recovery_" + uuid4().hex)
    if "lib.db" in sys.modules:
        raise RuntimeError("Run in a fresh process")
    from lib.db import db, ensure_indexes
    from routers.clients import get_logo
    from lib.automatic_backups import recover_backup, encrypt, decrypt, backup_key
    from routers.backups import read_archive, write_backup, identity, attachment_gaps
    from scripts.verify_recovery import compare, check_manifest
    from fastapi import UploadFile
    from routers.backups import restore_backup

    await db.command("ping")
    if await db.list_collection_names():
        raise RuntimeError("Expected empty target")
    raw = recover_backup(day)
    manifest, data = read_archive(raw)
    if manifest["counts"] != {k: len(v) for k, v in data.items()}:
        raise ValueError("Counts differ")
    await ensure_indexes()
    # Exclusive empty target. No live register operations or synthetic period guards.
    for name, rows in data.items():
        for row in rows:
            await db[name].insert_one(dict(row, _id=next(iter(identity(name, row).values()))))
    if await compare(db, data):
        raise RuntimeError("Source archive comparison failed")
    print("Exact source restore", sum(map(len, data.values())), "records", flush=True)
    additions = list(supplements(data))
    for row in additions:
        await db.client_logos.insert_one(dict(row, _id=row["client_id"]))
    data["client_logos"].extend(additions)
    for row in data["client_logos"]:
        response = await get_logo(row["client_id"])
        if response.body != row["data"] or response.media_type != row["content_type"]:
            raise RuntimeError("Logo retrieval failed")
    if any(attachment_gaps(data).values()) or await compare(db, data):
        raise RuntimeError("Incomplete recovery")
    output = io.BytesIO()
    await write_backup(output, validate=True)
    label = "isolated/" + day
    sealed = encrypt(output.getvalue(), backup_key(), label)
    rebuilt = decrypt(sealed, backup_key(), label)
    m, rows = read_archive(rebuilt)
    check_manifest(m, rows)
    if rows != data:
        raise RuntimeError("Re-export changed records")
    retry = await restore_backup(UploadFile(io.BytesIO(rebuilt)), sha256(rebuilt).hexdigest())
    if retry["added"] or await compare(db, data):
        raise RuntimeError("Retry changed records")
    with os.fdopen(os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
        f.write(sealed)
    if decrypt(Path(destination).read_bytes(), backup_key(), label) != rebuilt:
        raise RuntimeError("Encrypted file readback failed")
    print("Supplemented", len(additions), "logos. Encrypted round trip and retry passed",
          {k: len(rows[k]) for k in ("workers", "resume_files", "client_logos", "attendance_periods")})


if __name__ == "__main__":
    try:
        asyncio.run(restore(date.fromisoformat(sys.argv[1]).isoformat(), sys.argv[2], sys.argv[3]))
    except Exception as error:
        print("Recovery incomplete", type(error).__name__, "line", error.__traceback__.tb_lineno)
        sys.exit(1)
