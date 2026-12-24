"""Accept Cloudflare account hostnames without enabling plaintext HTTP."""
import re

ACCOUNT_HOST = r"[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com/?"


def normalize_endpoint(value):
    if re.fullmatch(ACCOUNT_HOST, value):
        return "https://" + value
    return value
