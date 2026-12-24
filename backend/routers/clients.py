"""Client companies: public read and session-protected admin CRUD with logo upload."""

import os
import re
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from bson.binary import Binary

from lib.auth import require_admin
from lib.companies import company_name_key, company_name_query, invoice_company
from lib.client_assets import bundled_logo
from lib.db import db
from lib.workforce import archive_company, rename_roster_company
from models.clients import Client, ClientCreate, ClientUpdate, PublicClient
from models.bws import Ok

router = APIRouter()

LOGO_DIR = Path(__file__).parent.parent / "uploads" / "logos"
LOGO_DIR.mkdir(parents=True, exist_ok=True)
ALLOWED_EXT = {".png", ".jpg", ".jpeg", ".webp", ".svg"}
MEDIA_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml"}
MAX_LOGO_BYTES = 2 * 1024 * 1024



# ---------- public ----------
@router.get("/clients", response_model=list[PublicClient])
async def list_public_clients() -> list[PublicClient]:
    docs = await db.clients.find({"visible": True, "archived": {"$ne": True}}, {"_id": 0}).sort("sort_order", 1).to_list(200)
    return [PublicClient(**d) for d in docs]


@router.get("/clients/{client_id}/logo")
async def get_logo(client_id: str) -> Response:
    doc = await db.clients.find_one({"id": client_id})
    if not doc or not doc.get("logo_filename"):
        raise HTTPException(status_code=404, detail="No logo on file")
    logo = await db.client_logos.find_one({"client_id": client_id})
    if logo:
        return Response(
            content=logo["data"],
            media_type=logo["content_type"],
            headers={"Cache-Control": "public, max-age=3600"},
        )
    # Support files from older installations until they are re-uploaded.
    stored = LOGO_DIR / f"{client_id}__{doc['logo_filename']}"
    if stored.exists():
        return FileResponse(stored)
    fallback = await bundled_logo(db, doc)
    if fallback:
        return Response(content=fallback["data"], media_type=fallback["content_type"])
    raise HTTPException(status_code=404, detail="No logo on file")


# ---------- admin ----------
@router.get("/admin/clients", response_model=list[Client], dependencies=[Depends(require_admin)])
async def list_all_clients(archived: bool = False) -> list[Client]:
    docs = await db.clients.find({"archived": True} if archived else {"archived": {"$ne": True}}, {"_id": 0}).sort("sort_order", 1).to_list(200)
    billing = await db.invoice_companies.find({}).to_list(None)
    by_id = {row["id"]: row for row in billing}
    by_name = {company_name_key(row["name"]): row for row in billing}
    result = []
    for doc in docs:
        saved = by_id.get(doc["id"]) or by_name.get(company_name_key(doc["name"]))
        view = invoice_company(doc, saved)
        result.append(Client(**{**doc, "billing_address": view.address, "gstin": view.gstin}))
    return result


@router.post("/admin/clients", response_model=Client, dependencies=[Depends(require_admin)])
async def create_client(payload: ClientCreate) -> Client:
    if (payload.outcome or "").strip() and not (payload.approval_reference or "").strip():
        raise HTTPException(422, "Record the client approval reference before publishing a result")
    existing = await db.clients.find_one(company_name_query(payload.name))
    if existing:
        if existing.get("archived"):
            raise HTTPException(409, "This company is archived. Restore it from Archived companies.")
        raise HTTPException(409, "This company is already saved. Select it from the company list.")
    billing = await db.invoice_companies.find_one(company_name_query(payload.name))
    count = await db.clients.count_documents({})
    client = Client(**payload.model_dump(), sort_order=count, **({"id": billing["id"]} if billing else {}))
    await db.clients.insert_one(client.model_dump())
    if billing and billing.get("archived"):
        await db.invoice_companies.update_one({"id": billing["id"]}, {"$set": {"archived": False}})
    return client


@router.patch("/admin/clients/{client_id}", response_model=Client, dependencies=[Depends(require_admin)])
async def update_client(client_id: str, payload: ClientUpdate) -> Client:
    changes = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None}
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to update")
    before = await db.clients.find_one({"id": client_id})
    if not before:
        raise HTTPException(status_code=404, detail="Client not found")
    outcome = changes.get("outcome", before.get("outcome")) or ""
    if outcome.strip() and (outcome != before.get("outcome") or "approval_reference" in changes
                            or (changes.get("visible") and not before.get("visible"))):
        reference = changes.get("approval_reference", before.get("approval_reference"))
        if not (reference or "").strip() or (outcome != before.get("outcome") and "approval_reference" not in changes):
            raise HTTPException(422, "Record the client approval reference before publishing a result")
    if not outcome.strip() and "outcome" in changes:
        changes["approval_reference"] = ""
    if "name" in changes:
        other = await db.clients.find_one(company_name_query(changes["name"]))
        if other and other["id"] != client_id:
            raise HTTPException(409, "A company with that name is already saved")
    doc = await db.clients.find_one_and_update(
        {"id": client_id}, {"$set": changes}, return_document=True, projection={"_id": 0}
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Client not found")

    # Keep the compatibility invoice-company record in sync. Some older companies
    # were first created in Invoice, while newer records live primarily in clients.
    # Updating either active or archived profiles must produce one consistent set of
    # billing details when the company is later selected or restored.
    billing_changes = {}
    if "name" in changes:
        billing_changes["name"] = changes["name"]
        await rename_roster_company(db, client_id, changes["name"])
    if "billing_address" in changes:
        billing_changes["address"] = changes["billing_address"]
    if "gstin" in changes:
        billing_changes["gstin"] = changes["gstin"]
    if billing_changes:
        billing = await db.invoice_companies.find({
            "$or": [{"id": client_id}, company_name_query(before["name"])]
        }).to_list(None)
        for record in billing:
            await db.invoice_companies.update_one({"id": record["id"]}, {"$set": billing_changes})
    return Client(**doc)


@router.post("/admin/clients/{client_id}/logo", response_model=Client, dependencies=[Depends(require_admin)])
async def upload_logo(client_id: str, file: UploadFile = File(...)) -> Client:
    doc = await db.clients.find_one({"id": client_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Client not found")

    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXT:
        raise HTTPException(status_code=400, detail=f"Unsupported image type: {ext or 'unknown'}")

    data = await file.read(MAX_LOGO_BYTES + 1)
    if len(data) > MAX_LOGO_BYTES:
        raise HTTPException(status_code=413, detail="Logo must be 2 MB or smaller")

    safe = re.sub(r"[^A-Za-z0-9._-]", "_", Path(file.filename or "logo").name)
    await db.client_logos.update_one(
        {"client_id": client_id},
        {"$set": {"data": Binary(data), "content_type": MEDIA_TYPES[ext]}},
        upsert=True,
    )
    await db.clients.update_one({"id": client_id}, {"$set": {"logo_filename": safe}})
    doc["logo_filename"] = safe
    return Client(**doc)


@router.delete("/admin/clients/{client_id}", response_model=Ok, dependencies=[Depends(require_admin)])
async def delete_client(client_id: str) -> Ok:
    client = await db.clients.find_one({"id": client_id})
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    await archive_company(db, client, True)
    return Ok(ok=True)


@router.post("/admin/clients/{client_id}/restore", response_model=Client, dependencies=[Depends(require_admin)])
async def restore_client(client_id: str) -> Client:
    client = await db.clients.find_one({"id": client_id})
    if not client:
        raise HTTPException(404, "Company not found")
    await archive_company(db, client, False)
    return Client(**{**client, "archived": False})
