#!/bin/bash
# Genere la paire de cles Ed25519 des licences Canalix. A lancer sur le Mac,
# dans le dossier du projet :  bash tool/generate_license_keys.sh
#
# * La cle PRIVEE est ecrite dans ~/Documents/Canalix-cle-licence-PRIVEE.txt
#   (lisible seulement par toi). Elle ne s'affiche pas et n'entre jamais dans
#   le depot. Copie-la dans Supabase > Edge Functions > Secrets sous le nom
#   LICENSE_ED25519_PRIVATE_KEY, puis range le fichier dans ton gestionnaire
#   de mots de passe.
# * La cle PUBLIQUE est ajoutee a lib/config/license_keys.dart et a
#   tv/js/config.js (elle n'est pas secrete).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$HOME/Documents/Canalix-cle-licence-PRIVEE.txt"
if [ -e "$OUT" ]; then
  echo "Le fichier $OUT existe deja : rien n'est remplace." >&2
  echo "Pour une rotation, deplace-le d'abord (et garde l'ancienne cle publique dans la liste)." >&2
  exit 1
fi
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
umask 077
# OpenSSL 3 (Homebrew) de preference : l'OpenSSL de macOS ne gere pas toujours Ed25519.
OPENSSL=openssl
for c in /opt/homebrew/opt/openssl@3/bin/openssl /usr/local/opt/openssl@3/bin/openssl; do
  [ -x "$c" ] && OPENSSL="$c" && break
done
if ! "$OPENSSL" genpkey -algorithm ed25519 -outform DER -out "$TMP/k.der" 2>/dev/null; then
  echo "OpenSSL ne sait pas creer de cle Ed25519 ici. Installe-le : brew install openssl@3" >&2
  exit 1
fi
# DER PKCS#8 Ed25519 : les 32 derniers octets sont la graine privee.
SEED=$(tail -c 32 "$TMP/k.der" | base64 | tr '+/' '-_' | tr -d '=\n')
PUB=$("$OPENSSL" pkey -inform DER -in "$TMP/k.der" -pubout -outform DER | tail -c 32 | base64 | tr '+/' '-_' | tr -d '=\n')
{
  echo "# Canalix : cle PRIVEE des licences (secret Supabase LICENSE_ED25519_PRIVATE_KEY)."
  echo "# Ne jamais la mettre dans le code, un courriel ou une conversation."
  echo "$SEED"
} > "$OUT"
chmod 600 "$OUT"
python3 - "$PUB" <<'PY'
import re, sys
pub = sys.argv[1]
p = "lib/config/license_keys.dart"
s = open(p).read()
s = re.sub(r"const licensePublicKeys = <String>\[(.*?)\];",
           lambda m: "const licensePublicKeys = <String>[" + (m.group(1).strip() + ", " if m.group(1).strip() else "") + f"'{pub}'];", s, flags=re.S)
open(p, "w").write(s)
p = "tv/js/config.js"
s = open(p).read()
s = re.sub(r"licensePubKeys: \[(.*?)\]",
           lambda m: "licensePubKeys: [" + (m.group(1).strip() + ", " if m.group(1).strip() else "") + f"'{pub}']", s, flags=re.S)
open(p, "w").write(s)
PY
echo "Cle privee ecrite dans : $OUT (non affichee)"
echo "Cle publique ajoutee a l'app et a la tele : $PUB"
python3 tool/check_release_config.py
