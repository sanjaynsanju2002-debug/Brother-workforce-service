"""Encrypted, owner-only business snapshot recovery in the existing object store."""
import asyncio
import logging
import os
from datetime import datetime
from hashlib import sha256
from tempfile import TemporaryFile
from zoneinfo import ZoneInfo
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from botocore.exceptions import ClientError
from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool

PREFIX="bws-private-backups/v1/"
MAGIC=b"BWSBAK1"
IST=ZoneInfo("Asia/Kolkata")
log=logging.getLogger(__name__)
_run_lock=asyncio.Lock()

def backup_key():
    try:
        k=bytes.fromhex(os.environ.get("BWS_BACKUP_KEY",""))
        if len(k)==32: return k
    except ValueError: pass
    return None

def configured():
    return bool(backup_key() and os.environ.get("R2_BUCKET") and os.environ.get("R2_ENDPOINT"))

def encrypt(raw,key,name):
    nonce=os.urandom(12)
    return MAGIC+nonce+AESGCM(key).encrypt(nonce,raw,name.encode())

def decrypt(raw,key,name):
    if not raw.startswith(MAGIC): raise ValueError("Not a BWS encrypted backup")
    return AESGCM(key).decrypt(raw[7:19],raw[19:],name.encode())

def storage():
    from routers.public import _r2,R2_BUCKET
    if not configured(): raise HTTPException(409,"Automatic backup storage has not been configured")
    return _r2(),R2_BUCKET

def object_name(day):
    return PREFIX+day+".bwsbak"

def object_exists(name):
    obj,bucket=storage()
    try:
        obj.head_object(Bucket=bucket,Key=name)
        return True
    except ClientError as e:
        if str(e.response.get("Error",{}).get("Code")) not in {"404","NotFound","NoSuchKey"}:raise
        return False

def save_object(name, source, key):
    from routers.backups import file_chunks

    obj, bucket = storage()
    nonce = os.urandom(12)
    encryptor = Cipher(algorithms.AES(key), modes.GCM(nonce)).encryptor()
    encryptor.authenticate_additional_data(name.encode())
    plaintext_hash = sha256()
    header = MAGIC + nonce
    encrypted_hash = sha256(header)
    with TemporaryFile() as ciphertext:
        ciphertext.write(header)
        for chunk in file_chunks(source):
            plaintext_hash.update(chunk)
            encrypted = encryptor.update(chunk)
            ciphertext.write(encrypted)
            encrypted_hash.update(encrypted)
        trailer = encryptor.finalize() + encryptor.tag
        ciphertext.write(trailer)
        encrypted_hash.update(trailer)
        length = ciphertext.tell()
        ciphertext.seek(0)
        # The envelope and plaintext checksum remain readable by existing recovery code.
        obj.put_object(Bucket=bucket, Key=name, Body=ciphertext, ContentLength=length,
                       ContentType="application/octet-stream", Metadata={"sha256": plaintext_hash.hexdigest()})

    uploaded = obj.get_object(Bucket=bucket, Key=name)["Body"]
    uploaded_hash = sha256()
    uploaded_length = 0
    try:
        for chunk in file_chunks(uploaded):
            uploaded_length += len(chunk)
            if uploaded_length > length:
                raise ValueError("Backup readback failed")
            uploaded_hash.update(chunk)
    finally:
        uploaded.close()
    if uploaded_length != length or uploaded_hash.digest() != encrypted_hash.digest():
        raise ValueError("Backup readback failed")

async def run_backup():
    from routers.backups import write_backup
    if not configured(): raise HTTPException(409,"Automatic backup storage has not been configured")
    day=datetime.now(IST).date().isoformat()
    name=object_name(day)
    async with _run_lock:
        if await run_in_threadpool(object_exists,name): return {"date":day,"already_exists":True}
        with TemporaryFile() as source:
            manifest = await write_backup(source, validate=True)
            source.seek(0)
            await run_in_threadpool(save_object, name, source, backup_key())
        gaps = {
            "missing_resumes": len(manifest["missing_resume_ids"]),
            "missing_logos": manifest["missing_logo_count"],
            "missing_documents": manifest["missing_document_count"],
        }
        if any(gaps.values()):
            log.warning("Automatic business backup for %s stored with missing attachments %s", day, gaps)
        else:
            log.info("Automatic business backup readback passed for %s", day)
    return {"date":day,"already_exists":False, **gaps}

def list_backups():
    if not configured(): return {"configured":False,"backups":[]}
    obj,bucket=storage()
    pag=obj.get_paginator("list_objects_v2")
    items=[]
    for page in pag.paginate(Bucket=bucket,Prefix=PREFIX,PaginationConfig={"MaxItems":1000}):
        for item in page.get("Contents",[]):
            name=item["Key"]
            if name.startswith(PREFIX) and name.endswith(".bwsbak"):
                items.append({"date":name[len(PREFIX):-7],"size":item["Size"],"created_at":item["LastModified"].isoformat()})
    return {"configured":True,"backups":sorted(items,key=lambda x:x["date"],reverse=True)[:60]}

def recover_backup(day):
    from routers.backups import read_archive
    name=object_name(day)
    obj,bucket=storage()
    data=obj.get_object(Bucket=bucket,Key=name)
    try:raw=decrypt(data["Body"].read(70*1024*1024+1),backup_key(),name)
    finally:data["Body"].close()
    if sha256(raw).hexdigest()!=data.get("Metadata",{}).get("sha256"):raise ValueError("Backup checksum mismatch")
    read_archive(raw)
    return raw

async def scheduler():
    """One verified snapshot per India date; retry failures without deleting backups."""
    while True:
        try:
            if configured() and datetime.now(IST).hour>=3:
                await run_backup()
        except asyncio.CancelledError: raise
        except HTTPException as exc:
            log.warning("Automatic business backup could not finish (HTTP %s): %s", exc.status_code, exc.detail)
        except ClientError as exc:
            log.warning("Automatic business backup storage request failed (HTTP %s).",
                        exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode", "unknown"))
        except Exception:
            log.warning("Automatic business backup failed; will retry. Check storage and the owner backup panel.",exc_info=False)
        if configured() and datetime.now(IST).hour >= 3:
            try:
                from lib.db import db
                from lib.recovery_snapshot import run
                await run(db)
                if datetime.now(IST).date().isoformat() == "2026-12-24":
                    await release_checkpoint(db)
            except Exception as exc:
                log.warning("Database recovery export failed (%s). Check private storage.", type(exc).__name__)
        await asyncio.sleep(1800)


async def release_checkpoint(db):
    """Preserve the pre-logo daily archive. Save a separate pair once for the audit."""
    from routers.backups import write_backup
    from lib.recovery_snapshot import export

    prefix = "bws-private-checkpoints/post-logo-v1/"
    async with _run_lock:
        for kind in ("business", "database"):
            name = prefix + kind + ".sealed"
            if await run_in_threadpool(object_exists, name):
                continue
            with TemporaryFile() as out:
                if kind == "business":
                    manifest = await write_backup(out, validate=True)
                    if (manifest["missing_resume_ids"] or manifest["missing_logo_count"]
                            or manifest["missing_document_count"]):
                        log.warning("Recovery checkpoint has attachment gaps")
                        continue
                    count = sum(manifest["counts"].values())
                else:
                    groups = await export(db, out)
                    count = sum(group["count"] for group in groups)
                out.seek(0)
                await run_in_threadpool(save_object, name, out, backup_key())
                log.info("Recovery checkpoint readback passed for %s (%d records)", kind, count)
