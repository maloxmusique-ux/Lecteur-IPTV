# Resultats de verification

| Element | Valeur |
|---|---|
| Date (UTC) | 2026-12-04T01:57:55Z |
| Commit Git teste | `ec472a326cc5ca085b27025e5e74f93e14286538` |
| Fichiers suivis modifies non commites | 0 |
| Flutter | Flutter 3.47.9 • channel stable • https://github.com/flutter/flutter.git |
| Deno | deno 2.9.6 (stable, release, x86_64-unknown-linux-gnu) |
| Node | v22.23.5 |
| jsdom | 24.1.3 |
| PostgreSQL | postgres (PostgreSQL) 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) |
| Configuration de production (`python3 tool/check_release_config.py`) | REFUSE (cle absente ou invalide) |
| Compilation CI | locale (pas de CI) |

| Suite | Commande | Date (UTC) | Resultat | Duree | Resume |
|---|---|---|---|---|---|
| flutter analyze | `flutter analyze` | 2026-12-04T01:57:14Z | REUSSI | 3 s | No issues found! (ran in 1.9s) |
| flutter test | `flutter test` | 2026-12-04T01:57:17Z | REUSSI | 27 s | 00:22 +113: All tests passed! |
| deno check | `bash -c python3 supabase/bundle/build.py >/dev/null && git diff --exit-code supabase/bundle >/dev/null && deno check supabase/functions/*/index.ts supabase/bundle/*.ts` | 2026-12-04T01:57:44Z | REUSSI | 0 s |  |
| deno test | `deno test -A supabase/tests/` | 2026-12-04T01:57:44Z | REUSSI | 5 s | ok / 60 passed / 0 failed / 28 ignored (4s) |
| PostgreSQL reel (concurrence) | `bash tool/test_db.sh` | 2026-12-04T01:57:49Z | REUSSI | 3 s | ok / 28 passed / 0 failed (1s) |
| licence tele | `node tv/test/license.test.js` | 2026-12-04T01:57:52Z | REUSSI | 1 s | licence tele : 20 tests reussis |
| navigation tele (jsdom) | `bash -c cd tv/test && (test -d node_modules \|\| npm install --silent) && node nav.test.js` | 2026-12-04T01:57:53Z | REUSSI | 2 s | navigation tele : 9 tests reussis (simulation jsdom, pas une vraie tele) |

Limites : tests automatiques seulement (logique, base reelle, navigateur simule). Aucun appareil physique, aucune tele, aucun paiement reel, aucun deploiement.
