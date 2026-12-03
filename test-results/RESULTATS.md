# Resultats de verification

| Element | Valeur |
|---|---|
| Date (UTC) | 2026-12-03T22:10:58Z |
| Commit Git teste | `f6b900f913c1571d47ae66f1d44a05deeee63030` |
| Fichiers suivis modifies non commites | 0 |
| Flutter | Flutter 3.47.9 • channel stable • https://github.com/flutter/flutter.git |
| Deno | deno 2.9.6 (stable, release, x86_64-unknown-linux-gnu) |
| Node | v22.23.5 |
| Playwright | 1.63.0 |
| jsdom | 24.1.3 |
| PostgreSQL | postgres (PostgreSQL) 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) |
| Configuration de production (`python3 tool/check_release_config.py`) | REFUSE (cle absente ou invalide) |
| Compilation CI | locale (pas de CI) |

| Suite | Commande | Date (UTC) | Resultat | Duree | Resume |
|---|---|---|---|---|---|
| flutter analyze | `flutter analyze` | 2026-12-03T22:10:14Z | REUSSI | 4 s | No issues found! (ran in 1.8s) |
| flutter test | `flutter test` | 2026-12-03T22:10:18Z | REUSSI | 25 s | 00:19 +100: All tests passed! |
| deno check | `bash -c python3 supabase/bundle/build.py >/dev/null && git diff --exit-code supabase/bundle >/dev/null && deno check supabase/functions/*/index.ts supabase/bundle/*.ts` | 2026-12-03T22:10:43Z | REUSSI | 0 s |  |
| deno test | `deno test -A supabase/tests/` | 2026-12-03T22:10:43Z | REUSSI | 6 s | ok / 47 passed / 0 failed / 21 ignored (5s) |
| PostgreSQL reel (concurrence) | `bash tool/test_db.sh` | 2026-12-03T22:10:49Z | REUSSI | 3 s | ok / 21 passed / 0 failed (1s) |
| licence tele | `node tv/test/license.test.js` | 2026-12-03T22:10:52Z | REUSSI | 1 s | licence tele : 20 tests reussis |
| navigation tele (jsdom) | `bash -c cd tv/test && (test -d node_modules \|\| npm install --silent) && node nav.test.js` | 2026-12-03T22:10:53Z | REUSSI | 3 s | navigation tele : 9 tests reussis (simulation jsdom, pas une vraie tele) |
| portail (Playwright) | `bash -c node tool/test_portal.js > test-results/logs/portail.out 2>&1; cat test-results/logs/portail.out; grep -q 'erreurs: \[\]' test-results/logs/portail.out && grep -q 'levee envoyee une fois: true' test-results/logs/portail.out && grep -q 'plus suspendu: true' test-results/logs/portail.out && echo 'portail : 5 controles reussis'` | 2026-12-03T22:10:56Z | REUSSI | 2 s | portail : 5 controles reussis |

Limites : tests automatiques seulement (logique, base reelle, navigateur simule). Aucun appareil physique, aucune tele, aucun paiement reel, aucun deploiement.
