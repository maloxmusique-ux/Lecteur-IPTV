#!/usr/bin/env python3
"""Refuse une compilation de production dont la securite est incomplete.

Verifie :
  * au moins une cle publique Ed25519 dans lib/config/license_keys.dart ;
  * memes cles dans tv/js/config.js (licensePubKeys) ;
  * chaque cle = 32 octets en base64url ;
  * la tele n'est pas en mode test (testMode: false).
Code de sortie 1 avec un message clair sinon. Usage : python3 tool/check_release_config.py
"""
import base64, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()

def keys_in(text, start_pattern):
    m = re.search(start_pattern + r"\s*[=:]?\s*(?:<String>)?\[(.*?)\]", text, re.S)
    if not m:
        return None
    return re.findall(r"['\"]([A-Za-z0-9_-]+)['\"]", m.group(1))

def valid(k):
    try:
        return len(base64.urlsafe_b64decode(k + "=" * (-len(k) % 4))) == 32
    except Exception:
        return False

errors = []
app = keys_in(read("lib/config/license_keys.dart"), r"const licensePublicKeys")
tv_cfg = read("tv/js/config.js")
tv = keys_in(tv_cfg, r"licensePubKeys")
if app is None:
    errors.append("lib/config/license_keys.dart : liste licensePublicKeys introuvable")
elif not app:
    errors.append("lib/config/license_keys.dart : aucune cle publique (lancer tool/generate_license_keys.sh sur le Mac)")
if tv is None:
    errors.append("tv/js/config.js : licensePubKeys introuvable")
elif not tv:
    errors.append("tv/js/config.js : aucune cle publique")
for k in (app or []) + (tv or []):
    if not valid(k):
        errors.append(f"cle invalide (32 octets base64url attendus) : {k[:12]}...")
if app and tv and sorted(app) != sorted(tv):
    errors.append("les cles de l'app et de la tele sont differentes")
if re.search(r"^\s*testMode\s*:\s*true", tv_cfg, re.M):
    errors.append("tv/js/config.js : testMode doit etre false en production")

if errors:
    print("CONFIGURATION DE PRODUCTION INCOMPLETE, compilation refusee :")
    for e in errors:
        print("  - " + e)
    sys.exit(1)
print(f"Configuration de production OK ({len(app)} cle(s) publique(s)).")
