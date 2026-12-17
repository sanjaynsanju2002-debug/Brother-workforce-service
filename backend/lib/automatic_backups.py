"""Encrypted, owner-only business snapshot recovery in the existing object store."""
import asyncio
import logging
import os
from datetime import datetime
from hashlib import sha256
from zoneinfo import ZoneInfo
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

def save_object(name,raw,key):
    obj,bucket=storage()
    ciphertext=encrypt(raw,key,name)
    # An ordinary private object; no public URL or ACL. Encryption authenticates the file and key.
    obj.put_object(Bucket=bucket,Key=name,Body=ciphertext,ContentType="application/octet-stream",
                   Metadata={"sha256":sha256(raw).hexdigest()})
    result=obj.get_object(Bucket=bucket,Key=name)
    try:
        uploaded=result["Body"].read(70*1024*1024+1)
    finally:result["Body"].close()
    verified=decrypt(uploaded,key,name)
    if sha256(verified).digest()!=sha256(raw).digest():raise ValueError("Backup readback failed")

async def run_backup():
    from routers.backups import download_backup,read_archive
    if not configured(): raise HTTPException(409,"Automatic backup storage has not been configured")
    day=datetime.now(IST).date().isoformat()
    name=object_name(day)
    async with _run_lock:
        if await run_in_threadpool(object_exists,name): return {"date":day,"already_exists":True}
        response=await download_backup()
        raw=bytes(response.body)
        # Validate the actual export before storing and read the encrypted object back.
        await run_in_threadpool(read_archive,raw)
        await run_in_threadpool(save_object,name,raw,backup_key())
    return {"date":day,"already_exists":False}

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
        except Exception:
            log.warning("Automatic business backup failed; will retry. Check storage and the owner backup panel.",exc_info=False)
        await asyncio.sleep(1800)
