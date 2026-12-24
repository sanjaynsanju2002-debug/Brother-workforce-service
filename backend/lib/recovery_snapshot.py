"""Private database recovery files. Never expose these through the business ZIP routes."""

from datetime import datetime
from hashlib import sha256
from tempfile import TemporaryFile
from zipfile import ZipFile, ZIP_DEFLATED

from bson import BSON
from starlette.concurrency import run_in_threadpool
from lib import automatic_backups as auto

PREFIX = "bws-private-recovery/v1/"
# Never replay active authentication or temporary throttling state.
TEMPORARY = {
    "admin_sessions",
    "employee_attendance_sessions",
    "admin_login_attempts",
    "employee_login_attempts",
    "public_rate_limits", "recycle",
}
LIMIT = 128 * 1024 * 1024


async def export(db, output):
    names = sorted(
        n
        for n in await db.list_collection_names()
        if n not in TEMPORARY and not n.startswith("system.")
    )
    if not {"workers", "clients", "invoices"} <= set(names):
        raise ValueError("Incomplete database inventory")
    groups = []
    size = 0
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        for i, name in enumerate(names):
            indexes = await db[name].list_indexes().to_list(None)
            count = 0
            digest = sha256()
            with archive.open(f"{i}.bson", "w") as member:
                async for row in db[name].find({}, batch_size=32):
                    raw = BSON.encode(row)
                    size += len(raw)
                    if size > LIMIT:
                        raise ValueError("Database recovery file exceeds capacity")
                    digest.update(raw)
                    member.write(raw)
                    count += 1
            if count != await db[name].count_documents({}):
                raise ValueError("Collection changed during recovery export")
            groups.append(
                dict(name=name, indexes=indexes, count=count, digest=digest.digest())
            )
        archive.writestr(
            "inventory.bson",
            BSON.encode(dict(groups=groups, created=datetime.now(auto.IST))),
        )
    return groups


async def run(db):
    day = datetime.now(auto.IST).date().isoformat()
    name = PREFIX + day + ".sealed"
    if await run_in_threadpool(auto.object_exists, name):
        return
    with TemporaryFile() as out:
        groups = await export(db, out)
        out.seek(0)
        await run_in_threadpool(auto.save_object, name, out, auto.backup_key())
    auto.log.info(
        "Database recovery readback passed for %s: %d collections, %d records",
        day,
        len(groups),
        sum(g["count"] for g in groups),
    )
