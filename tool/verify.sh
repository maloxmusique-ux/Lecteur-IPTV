#!/bin/bash
# Execute TOUTES les verifications et ecrit un rapport tracable :
# hash Git du code teste, versions des outils, resultat de chaque suite.
# Usage : bash tool/verify.sh [fichier]   (defaut : test-results/RESULTATS.md)
# Le rapport n'est jamais recopie d'un ancien : il est refait a chaque fois.
set -uo pipefail
cd "$(dirname "$0")/.."
OUT=${1:-test-results/RESULTATS.md}
mkdir -p "$(dirname "$OUT")" test-results/logs
HASH=$(git rev-parse HEAD 2>/dev/null || echo inconnu)
DIRTY=$(git status --porcelain --untracked-files=no 2>/dev/null | grep -v '^?? ' | wc -l | tr -d ' ')
ver() { "$@" 2>/dev/null | head -1 || echo "absent"; }
FLUTTER=$(flutter --version 2>/dev/null | head -1 || echo absent)
DENO=$(ver deno --version)
NODE=$(ver node --version)
PG=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
PGV=$([ -n "$PG" ] && "$PG/postgres" --version || echo absent)
FAIL=0
ROWS=""
step() {
  local name=$1; shift
  local log="test-results/logs/$(echo "$name" | tr ' /' '__').log"
  local t0=$(date +%s)
  local when=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  local cmd="$*"
  if "$@" >"$log" 2>&1; then res="REUSSI"; else res="ECHEC"; FAIL=1; fi
  local summary=$(grep -aE "All tests passed|tests? failed|Some tests|passed \||[0-9]+ passed|tests reussis|controles reussis|No issues found|issues? found|Configuration de production|INCOMPLETE|error" "$log" | sed 's/\x1b\[[0-9;]*m//g' | tail -1)
  ROWS="$ROWS| $name | \`${cmd//|/\\|}\` | $when | $res | $(( $(date +%s) - t0 )) s | ${summary//|/\/} |\n"
}
step "flutter analyze" flutter analyze
step "flutter test" flutter test
step "deno check" bash -c "python3 supabase/bundle/build.py >/dev/null && git diff --exit-code supabase/bundle >/dev/null && deno check supabase/functions/*/index.ts supabase/bundle/*.ts"
step "deno test" deno test -A supabase/tests/
step "PostgreSQL reel (concurrence)" bash tool/test_db.sh
step "licence tele" node tv/test/license.test.js
step "navigation tele (jsdom)" bash -c "cd tv/test && (test -d node_modules || npm install --silent) && node nav.test.js"
step "portail (Playwright)" bash -c "node tool/test_portal.js > test-results/logs/portail.out 2>&1; cat test-results/logs/portail.out; grep -q 'erreurs: \[\]' test-results/logs/portail.out && grep -q 'levee envoyee une fois: true' test-results/logs/portail.out && grep -q 'plus suspendu: true' test-results/logs/portail.out && echo 'portail : 5 controles reussis'"
# Attendu : refus tant que la cle de production n'est pas inscrite.
if python3 tool/check_release_config.py >test-results/logs/config.log 2>&1; then CFG="OK (cles presentes)"; else CFG="REFUSE (cle absente ou invalide)"; fi
{
  echo "# Resultats de verification"
  echo
  echo "| Element | Valeur |"
  echo "|---|---|"
  echo "| Date (UTC) | $(date -u +%Y-%m-%dT%H:%M:%SZ) |"
  echo "| Commit Git teste | \`$HASH\` |"
  echo "| Fichiers suivis modifies non commites | $DIRTY |"
  echo "| Flutter | $FLUTTER |"
  echo "| Deno | $DENO |"
  echo "| Node | $NODE |"
  echo "| Playwright | $(node -e "console.log(require('playwright/package.json').version)" 2>/dev/null || echo absent) |"
  echo "| jsdom | $(cd tv/test && node -e "console.log(require('jsdom/package.json').version)" 2>/dev/null || echo absent) |"
  echo "| PostgreSQL | $PGV |"
  echo "| Configuration de production (\`python3 tool/check_release_config.py\`) | $CFG |"
  echo "| Compilation CI | ${GITHUB_RUN_ID:-locale (pas de CI)} |"
  echo
  echo "| Suite | Commande | Date (UTC) | Resultat | Duree | Resume |"
  echo "|---|---|---|---|---|---|"
  printf "%b" "$ROWS"
  echo
  echo "Limites : tests automatiques seulement (logique, base reelle, navigateur simule). Aucun appareil physique, aucune tele, aucun paiement reel, aucun deploiement."
  [ "$DIRTY" = "0" ] || echo "ATTENTION : des fichiers suivis etaient modifies sans commit ; ces resultats ne correspondent pas exactement a $HASH."
} >"$OUT"
cat "$OUT"
exit $FAIL
