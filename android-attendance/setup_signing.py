"""One-time setup on a BWS owner-controlled computer. No passwords in shell history."""
import argparse
import base64
import getpass
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

REPO = "sanjaynsanju2002-debug/Brother-workforce-service"
ALIAS = "bwsattendance"
PREFIX = "BWS_ANDROID_"


def gh(*args, payload=None):
    return subprocess.run(["gh", *args, "--repo", REPO], input=payload, stdout=subprocess.PIPE,
                          check=True).stdout


def certificate(path, password, create=False):
    env = dict(os.environ, BWS_LOCAL_PASSWORD=password)
    def keytool(*args):
        return subprocess.run(["keytool", *args, "-keystore", str(path), "-alias", ALIAS,
                               "-storetype", "PKCS12", "-storepass:env", "BWS_LOCAL_PASSWORD"],
                              env=env, check=True, stdout=subprocess.PIPE).stdout

    if create:
        if path.exists():
            raise SystemExit("Refusing to replace an existing backup.")
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        keytool("-genkeypair", "-keyalg", "RSA", "-keysize", "3072", "-validity", "14610",
                "-dname", "CN=BWS Attendance, O=Brothers Workforce Solutions, C=IN")
        path.chmod(0o600)
    # Require a usable private key, then retrieve the public fingerprint.
    keytool("-certreq")
    return hashlib.sha256(keytool("-exportcert")).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", type=Path, help="Private backup path outside source folders, ending in .p12")
    parser.add_argument("--resume", action="store_true", help="Resume setup using the same BWS backup")
    args = parser.parse_args()
    path = args.backup.expanduser().resolve()
    os.umask(0o077)
    if not sys.stdin.isatty() or not shutil.which("keytool") or not shutil.which("gh"):
        raise SystemExit("Run in a private terminal with JDK 17 and GitHub CLI installed.")
    if path.suffix != ".p12" or any((p / ".git").exists() for p in path.parents):
        raise SystemExit("Choose a private .p12 backup location outside any Git repository.")
    if path.exists() != args.resume:
        raise SystemExit("Use a new backup path, or --resume with your existing backup.")
    secrets = json.loads(gh("secret", "list", "--json", "name"))
    variables = json.loads(gh("variable", "list", "--json", "name,value"))
    pin = next((v["value"] for v in variables if v["name"] == PREFIX + "SIGNER_SHA256"), None)
    if any(s["name"].startswith(PREFIX) for s in secrets) and not pin:
        raise SystemExit("Signing settings already exist without a pin. Review them before continuing.")
    if pin and not args.resume:
        raise SystemExit("A signing certificate is already pinned. Never create a replacement for an update.")
    print("Target:", REPO)
    print("Keep the backup offline and save its password separately in your password manager.")
    password = getpass.getpass("Backup password (at least 24 random characters): ")
    if not args.resume and (len(password) < 24 or not password.isascii() or password != getpass.getpass("Confirm password: ")):
        raise SystemExit("Use matching passwords of at least 24 ASCII characters.")
    fingerprint = certificate(path, password, create=not args.resume)
    if pin and pin.lower() != fingerprint:
        raise SystemExit("Certificate mismatch. No signing setting changed.")
    print("Public certificate SHA-256:", fingerprint)
    if input("Type BWS to configure GitHub Actions secrets for this certificate: ") != "BWS":
        raise SystemExit("Backup retained locally. No GitHub change.")
    gh("variable", "set", PREFIX + "SIGNER_SHA256", "--body", fingerprint)
    for name, value in [("KEY_ALIAS", ALIAS.encode()), ("STORE_PASSWORD", password.encode()),
                        ("KEY_PASSWORD", password.encode()), ("KEYSTORE_B64", base64.b64encode(path.read_bytes()))]:
        gh("secret", "set", PREFIX + name, payload=value)
    print("Configured. Use the public fingerprint above for BWS_ANDROID_SIGNER_SHA256 in Render.")


if __name__ == "__main__":
    main()
