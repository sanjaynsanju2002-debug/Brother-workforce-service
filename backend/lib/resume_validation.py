"""Validate resume signatures and reject active Office content before storage."""
from io import BytesIO
from zipfile import ZipFile, BadZipFile
from fastapi import HTTPException

DOCX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def valid_docx(contents: bytes) -> bool:
    try:
        with ZipFile(BytesIO(contents)) as archive:
            entries = archive.infolist()
            names = {entry.filename for entry in entries}
            return (
                {"[Content_Types].xml", "word/document.xml"}.issubset(names)
                and len(entries) <= 500
                and sum(entry.file_size for entry in entries) <= 20 * 1024 * 1024
                and not any(
                    "vbaproject" in name.lower()
                    or name.lower().startswith("word/embeddings/")
                    or ".." in name.split("/")
                    for name in names
                )
            )
    except (BadZipFile, ValueError):
        return False


def resume_media(ext: str, contents: bytes) -> str:
    types = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".docx": DOCX_MEDIA_TYPE}
    valid = False
    if ext == ".pdf":
        valid = contents.startswith(b"%PDF-")
    elif ext == ".png":
        valid = contents.startswith(b"\x89PNG\r\n\x1a\n")
    elif ext in {".jpg", ".jpeg"}:
        valid = contents.startswith(b"\xff\xd8\xff")
    elif ext == ".docx":
        valid = valid_docx(contents)
    if not valid:
        raise HTTPException(422, "Choose a valid PDF, DOCX, PNG or JPEG resume. Legacy DOC and macro-enabled files are not accepted; export them to PDF.")
    return types[ext]
