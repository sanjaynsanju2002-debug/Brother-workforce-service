"""Classify explicit statutory remittances and clearly labelled legacy rows."""
import re


GST = re.compile(r"(?:GST|CGST|SGST|IGST)(?:\s+payment|\s+paid|\s+challan|\s+remittance)?(?:\s+(?:for|towards|to)\s+.+|\s*[-:/].*)?", re.I)
ESIC = re.compile(r"(?:ESIC|ESI)(?:\s+payment|\s+paid|\s+challan|\s+remittance|\s+contribution)?(?:\s+(?:for|towards|to)\s+.+|\s*[-:/].*)?", re.I)


def statutory_type(record):
    if record.get("cost_type") == "Payroll":
        return None
    explicit = record.get("statutory_type")
    if explicit in {"GST", "ESIC", "Other"}:
        return explicit if explicit != "Other" else None
    text = (record.get("description") or "").strip()
    if GST.fullmatch(text):
        return "GST"
    if ESIC.fullmatch(text):
        return "ESIC"
    return None
