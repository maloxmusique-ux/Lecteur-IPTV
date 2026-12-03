# Déploiement V3.2

Remplace DEPLOYMENT_V3_1.md. **Rien n'a été déployé, publié ni configuré.** Toutes les étapes avec
un secret sont faites par le propriétaire, sur ses propres appareils. Ne jamais coller une clé
privée dans une conversation, un courriel ou un ticket.

## 1. Sauvegarde
Supabase > Database > Backups : sauvegarde du jour. Les migrations n'ajoutent que des tables,
colonnes, fonctions, vues et index ; la V3.2 remplace aussi la fonction `redeem_and_grant`
(règle plus stricte).

## 2. Clés des licences (sur le Mac, dossier du projet)
```
cd ~/Developer/Canalix && git pull
bash tool/generate_license_keys.sh
python3 tool/check_release_config.py      # doit dire « Configuration de production OK »
git add lib/config/license_keys.dart tv/js/config.js
git commit -m "Cle publique des licences" && git push
```
- La clé privée reste dans `~/Documents/Canalix-cle-licence-PRIVEE.txt` (droits 600), jamais affichée, jamais dans Git.
- En faire une copie hors ligne (clé USB chiffrée ou gestionnaire de mots de passe). Sans elle, toutes les licences devront être remplacées par une nouvelle clé.

## 3. Base (SQL editor), dans l'ordre, après la sauvegarde
1. `supabase/migrations/20261201000000_securite_v2.sql`
2. `supabase/migrations/20261203000000_securite_v3.sql`
3. `supabase/migrations/20261204000000_v3_1.sql`
4. `supabase/migrations/20261205000000_v3_2.sql`

Contrôles :
- `select * from admin_stats;` répond une ligne ;
- `select count(*) from admin_devices;` = nombre d'appareils.

## 4. Secrets (Edge Functions > Secrets)
| Secret | Obligatoire |
|---|---|
| `LICENSE_ED25519_PRIVATE_KEY` (dernière ligne du fichier privé) | Oui : sans lui, aucune licence (503) |
| `LICENSE_ED25519_PUBLIC_KEY` (clé publique de l'étape 2) | Conseillé : détecte une erreur de copie |
| `ADMIN_PASSWORD` (10 caractères ou plus), `ADMIN_TOTP_SECRET` | Oui / conseillé |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*` (2,99 / 7,99 / 12,99 / 19,99 / 39,99 CAD) | Pour Stripe |
| `GOOGLE_SERVICE_ACCOUNT`, `GOOGLE_RTDN_TOKEN` | Pour Google Play |
| `TRIALS_PER_IP` (3), `TRIALS_PER_IP_MONTH` (6), `TV_NETWORKS_PER_DAY` (4) | Non (valeurs par défaut) |

## 5. Fonctions (Verify JWT désactivé)
`license`, `admin`, `stripe-webhook`, `store-notifications` : remplacer le code par
`supabase/bundle/<nom>.ts` (fichiers générés et vérifiés par la CI).

## 6. Vérifications après déploiement
```
URL=https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license
curl -s "$URL?pubkey"     # clé = celle de license_keys.dart ; sans clé privée : 503 explicite
curl -s -X POST $URL -H 'Content-Type: application/json' \
  -d '{"action":"status","device":"02:00:00:00:00:99","secret":"test-secret-1234567890"}'
```
- **Limite sans contournement** : dans un projet de test (pas la production), retirer le droit
  `execute` de `hit_rate_limit` à `service_role` ; la commande ci-dessus doit répondre
  `503 {"error":"rate_limit_unavailable"}`. Remettre le droit ensuite.
- **En-têtes d'adresse IP** : 130 requêtes en une minute avec des `X-Forwarded-For` différents
  doivent finir par `429`. Sinon, la limite par adresse et la détection des télés copiées ne sont
  pas fiables (KNOWN_ISSUES_V3_2, K9).
- Supprimer l'appareil de test : même commande avec `"action":"delete"`.

## 7. Branchements externes
Comme DEPLOYMENT_V2.md, section 6 : webhook Stripe et ses 9 événements, notifications Apple V2,
Pub/Sub Google. Tout en mode test d'abord.

## 8. Compilations
La CI compile après l'étape 2. Essai personnel sur un iPhone sans clé, en mode test (jamais en
release) : `flutter run --profile --dart-define=CANALIX_TEST_MODE=true`.
Ensuite : RELEASE_CHECKLIST_V3_2.md.

## Vérifier soi-même le code
```
bash tool/verify.sh      # toutes les suites ; rapport dans test-results/RESULTATS.md avec le commit
```
