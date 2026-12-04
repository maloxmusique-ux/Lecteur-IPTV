#!/bin/bash
# Captures de la fiche App Store sur un simulateur deja demarre (mode clair,
# francais). Utilisation : bash tool/captures.sh <id simulateur> <prefixe>
set -e
SIM="$1"; PREFIX="${2:-ecran}"; OUT="${OUT:-$HOME/Developer/Canalix-captures}"
mkdir -p "$OUT"
export PATH="/opt/homebrew/bin:$PATH"
cd "$(dirname "$0")/.."
xcrun simctl uninstall "$SIM" com.canalixtv.player 2>/dev/null || true
flutter test integration_test/captures_test.dart -d "$SIM" \
  --dart-define=CANALIX_TEST_MODE=true --dart-define=STORE=none 2>&1 |
while IFS= read -r line; do
  echo "$line"
  case "$line" in
    *CAPTURE:*) n="${line##*CAPTURE:}"; xcrun simctl io "$SIM" screenshot "$OUT/$PREFIX-$n.png" >/dev/null 2>&1 && echo "OK $PREFIX-$n" ;;
  esac
done
