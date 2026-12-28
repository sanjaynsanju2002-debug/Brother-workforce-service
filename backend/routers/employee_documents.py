"""Private employee proofs. Never return plaintext through list or write responses."""

import base64, io, json, os, re
from datetime import datetime, timezone
from uuid import UUID
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException, Request, Response
from PIL import Image
from starlette.concurrency import run_in_threadpool
from lib.automatic_backups import backup_key
from routers import operations, self_service as portal

patterns = {
    "UAN": r"[0-9]{12}",
    "ESI": r"[0-9]{10}",
    "PAN": r"[A-Z]{5}[0-9]{4}[A-Z]",
    "Aadhaar": r"[0-9]{4}",
    "Bank": r"[A-Z]{4}0[A-Z0-9]{6} [0-9]{6,20}",
}


def cipher():
    root = backup_key()
    if not root:
        raise HTTPException(503, "Secure storage unavailable")
    return AESGCM(
        HKDF(
            algorithm=hashes.SHA256(),
            length=32,
            salt=None,
            info=b"bws-employee-proof-v1",
        ).derive(root)
    )


def photo(value):
    if not value:
        return ""
    try:
        if not isinstance(value, str) or len(value) > 700000:
            raise ValueError
        with Image.open(
            io.BytesIO(base64.b64decode(value, validate=True)), formats=["JPEG", "PNG"]
        ) as im:
            if im.width * im.height > 6000000:
                raise ValueError
            im.thumbnail((1400, 1400))
            out = io.BytesIO()
            im.convert("RGB").save(out, format="JPEG", quality=82)
            if out.tell() > 500000:
                raise ValueError
            return base64.b64encode(out.getvalue()).decode()
    except Exception:
        raise HTTPException(422, "Use a smaller JPEG or PNG")


def summary(d):
    return {
        k: d[k]
        for k in (
            "id",
            "employee_name",
            "assignment_id",
            "kind",
            "masked",
            "status",
            "revision",
            "updated_at",
        )
    }


async def listing(query):
    rows = (
        await portal.db.employee_proofs.find(query, {"_id": 0, "sealed": 0})
        .sort("updated_at", -1)
        .to_list(None)
    )
    return [summary(row) for row in rows]


@portal.router.get("/proofs")
async def mine(request: Request):
    user = await portal.require_portal(request)
    return await listing({"assignment_id": user["id"], "company_id": user["client_id"]})


@portal.router.post("/proofs")
async def submit(request: Request):
    user = await portal.require_portal(request)
    if int(request.headers.get("content-length") or 0) > 710000:
        raise HTTPException(413)
    try:
        data = await request.json()
        kind = data["kind"]
        value = data["value"].strip().upper()
        if not re.fullmatch(patterns[kind], value) or (
            kind == "Aadhaar" and data.get("photo")
        ):
            raise ValueError
    except Exception:
        raise HTTPException(422, "Check document format")
    proof = await run_in_threadpool(photo, data.get("photo"))
    uid = operations.key("proof", user["client_id"], user["id"], kind)
    old = await portal.db.employee_proofs.find_one({"id": uid})
    if old and old["status"] == "Pending":
        raise HTTPException(409, "Already pending")
    nonce = os.urandom(12)
    sealed = nonce + cipher().encrypt(
        nonce, json.dumps(dict(value=value, photo=proof)).encode(), uid.encode()
    )
    doc = await operations.write_record(
        "employee_proofs",
        uid,
        dict(
            company_id=user["client_id"],
            assignment_id=user["id"],
            employee_name=user["full_name"],
            kind=kind,
            masked="••••" + value[-4:],
            sealed=base64.b64encode(sealed).decode(),
            status="Pending",
            reviewed_by=None,
            history=(old or {}).get("history", [])
            + [dict(action="Submitted", at=datetime.now(timezone.utc).isoformat())],
        ),
        data.get("revision"),
    )
    return summary(doc)


@portal.admin_router.get("/proofs")
async def queue(company_id: str):
    await operations.company(company_id)
    return await listing({"company_id": company_id})


@portal.admin_router.post("/proofs/{uid}/view")
async def view(uid: UUID, response: Response):
    doc = await portal.db.employee_proofs.find_one({"id": str(uid)})
    if not doc:
        raise HTTPException(404)
    response.headers["Cache-Control"] = "private, no-store"
    blob = base64.b64decode(doc["sealed"])
    return dict(
        **summary(doc),
        **json.loads(cipher().decrypt(blob[:12], blob[12:], str(uid).encode()))
    )


@portal.admin_router.put("/proofs/{uid}")
async def review(uid: UUID, request: Request, revision: int, status: str):
    doc = await portal.db.employee_proofs.find_one({"id": str(uid)})
    if not doc or doc["status"] != "Pending" or status not in ("Verified", "Resubmit"):
        raise HTTPException(409)
    actor = request.state.admin["name"]
    history = doc["history"] + [
        dict(action=status, by=actor, at=datetime.now(timezone.utc).isoformat())
    ]
    await operations.write_record(
        "employee_proofs",
        str(uid),
        dict(status=status, reviewed_by=actor, history=history),
        revision,
    )
    return {"status": status}
