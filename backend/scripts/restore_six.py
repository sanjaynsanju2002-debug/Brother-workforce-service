"""Verify a BWS six-collection supplement in disposable MongoDB with TTL disabled."""
import sys
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

from bson import BSON
from pymongo import MongoClient

from lib.automatic_backups import backup_key, decrypt

LABEL = "bws-six-v1"
NAMES = {"attendance_report_deliveries", "attendance_reminder_devices",
         "employee_portal_access", "visits", "invoice_counters", "journey_events"}

# The Atlas connector exposes names and keys. Reapply the application's options.
OPTIONS = {
    ("attendance_report_deliveries", "id"): {"unique": True},
    ("employee_portal_access", "id_1"): {"unique": True},
    ("attendance_reminder_devices", "token_hash_1"): {"unique": True},
    ("attendance_reminder_devices", "expires_at_1"): {"expireAfterSeconds": 0},
    ("journey_events", "expires_90_days"): {"expireAfterSeconds": 7776000},
}


def read_backup(path):
    payload = BSON(decrypt(path.read_bytes(), backup_key(), LABEL)).decode()
    if payload["format"] != LABEL or set(payload["collections"]) != NAMES:
        raise ValueError("Unexpected archive format")
    return payload["collections"]


def restore(path, socket):
    data = read_backup(path)
    socket = socket.resolve(strict=True)
    if not socket.is_socket() or socket.parent.stat().st_mode & 0o077:
        raise ValueError("Private Unix socket required")
    uri = "mongodb://" + quote(str(socket), safe="") + "/?directConnection=true"
    with MongoClient(uri, serverSelectionTimeoutMS=3000) as client:
        if client.admin.command("getParameter", 1, ttlMonitorEnabled=1)["ttlMonitorEnabled"]:
            raise ValueError("Use a disposable instance with TTL disabled")
        db = client["bws_six_" + uuid4().hex]
        if db.list_collection_names():
            raise RuntimeError("Target not empty")
        for name, group in data.items():
            target = db.create_collection(name)
            rows = group["records"]
            if rows:
                target.insert_many([r["document"].copy() for r in rows])
            for index in group["indexes"]:
                key = index["name"]
                if key != "_id_":
                    target.create_index(list(index["key"].items()), name=key,
                                        **OPTIONS.get((name, key), {}))
        for name, group in data.items():
            target = db[name]
            actual = target.index_information()
            indexes = group["indexes"]
            if set(actual) != {i["name"] for i in indexes}:
                raise ValueError("Index set mismatch")
            for index in indexes:
                key = index["name"]
                if actual[key]["key"] != list(index["key"].items()):
                    raise ValueError("Index keys differ")
                for option, value in OPTIONS.get((name, key), {}).items():
                    if actual[key].get(option) != value:
                        raise ValueError("Index option mismatch")
            restored = target.aggregate([
                {"$sort": {"_id": 1}},
                {"$project": {"_id": 0, "document": "$$ROOT", "fields": {"$map": {
                    "input": {"$objectToArray": "$$ROOT"}, "as": "f",
                    "in": ["$$f.k", {"$type": "$$f.v"}]}}}},
            ])
            for source, record in zip(group["records"], restored, strict=True):
                if source["fields"] != record["fields"] or BSON.encode(source["document"]) != BSON.encode(record["document"]):
                    raise ValueError("Restored document mismatch")
            print(name, len(group["records"]), "records", len(indexes), "indexes")
        print("Verified", sum(len(g["records"]) for g in data.values()), "records")


if __name__ == "__main__":
    try:
        restore(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception as exc:
        print("Verification failed", type(exc).__name__)
        sys.exit(1)
