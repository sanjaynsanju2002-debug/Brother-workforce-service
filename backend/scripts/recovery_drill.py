"""Read a dated private export and restore only into a new private local database."""

from datetime import date
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4
from zipfile import ZipFile
import sys

from bson import BSON, decode_file_iter
from pymongo import MongoClient
from lib import automatic_backups as auto
from lib.recovery_snapshot import PREFIX, LIMIT, TEMPORARY


def recover(raw, target):
    if target.list_collection_names():
        raise ValueError("Target must be empty")
    with ZipFile(BytesIO(raw)) as archive:
        if sum(x.file_size for x in archive.infolist()) > LIMIT + 16777216:
            raise ValueError("Oversized recovery archive")
        groups = BSON(archive.read("inventory.bson")).decode()["groups"]
        names = {g["name"] for g in groups}
        if (
            len(names) != len(groups)
            or names & TEMPORARY
            or not {"workers", "clients", "invoices"} <= names
        ):
            raise ValueError("Invalid inventory")
        for i, group in enumerate(groups):
            coll = target.create_collection(group["name"])
            digest = sha256()
            with archive.open(f"{i}.bson") as member:
                for row in decode_file_iter(member):
                    digest.update(BSON.encode(row))
                    coll.insert_one(row)
                    if BSON.encode(coll.find_one({"_id": row["_id"]})) != BSON.encode(
                        row
                    ):
                        raise ValueError("Record mismatch")
            if (
                digest.digest() != group["digest"]
                or coll.count_documents({}) != group["count"]
            ):
                raise ValueError("Collection mismatch")
            for index in group["indexes"]:
                if index["name"] != "_id_":
                    opts = {
                        k: v
                        for k, v in index.items()
                        if k not in {"v", "ns", "key", "background"}
                    }
                    coll.create_index(list(index["key"].items()), **opts)
            if set(coll.index_information()) != {x["name"] for x in group["indexes"]}:
                raise ValueError("Index mismatch")
    return len(groups), sum(g["count"] for g in groups)


def drill(day, path):
    path = Path(path).resolve(strict=True)
    if not path.is_socket() or path.parent.stat().st_mode & 0o077:
        raise ValueError("Private local socket required")
    name = PREFIX + date.fromisoformat(day).isoformat() + ".sealed"
    obj, bucket = auto.storage()
    response = obj.get_object(Bucket=bucket, Key=name)
    with response["Body"] as body:
        raw = auto.decrypt(body.read(LIMIT + 16777216), auto.backup_key(), name)
    if sha256(raw).hexdigest() != response["Metadata"]["sha256"]:
        raise ValueError("Checksum mismatch")
    with MongoClient(
        "mongodb://" + quote(str(path), safe="") + "/?directConnection=true"
    ) as client:
        if client.admin.command("getParameter", 1, ttlMonitorEnabled=1)[
            "ttlMonitorEnabled"
        ]:
            raise ValueError("Disable TTL in the disposable database")
        return recover(raw, client["drill_" + uuid4().hex])


if __name__ == "__main__":
    try:
        print("Verified collections and records", drill(*sys.argv[1:]))
    except Exception as exc:
        sys.exit("Recovery failed: " + type(exc).__name__)
