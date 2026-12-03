# Déploiement V3.1

Remplace DEPLOYMENT_V3.md. Rien n'a été déployé ni publié. Toutes les étapes avec un secret sont
faites par le propriétaire.

## 1. Sauvegarde
Supabase > Database > Backups : sauvegarde du jour (ou export CSV des tables). Les migrations
n'ajoutent que des tables, colonnes, fonctions, vues et index.

## 2. Clés des licences (Mac, dossier du projet)
```
cd ~/Developer/Canalix && git pull
bash tool/generate_license_keys.sh
git add lib/config/license_keys.dart tv/js/config.js
git commit -m "Cle publique des licences" && git push
```
La clé privée reste dans `~/Documents/Canalix-cle-licence-PRIVEE.txt` (jamais affichée, jamais dans Git).

## 3. Base (SQL editor), dans l'ordre
1. `supabase/migrations/20261201000000_securite_v2.sql`
2. `supabase/migrations/20261203000000_securite_v3.sql`
3. `supabase/migrations/20261204000000_v3_1.sql`

Contrôle : `select * from admin_stats;` répond une ligne.

## 4. Secrets (Edge Functions > Secrets)
| Secret | Obligatoire |
|---|---|
| `LICENSE_ED25519_PRIVATE_KEY` (dernière ligne du fichier privé) | Oui : sans lui, aucune licence |
| `LICENSE_ED25519_PUBLIC_KEY` (la clé publique de l'étape 2) | Conseillé : détecte une erreur de copie |
| `ADMIN_PASSWORD` (10+ caractères), `ADMIN_TOTP_SECRET` | Oui / conseillé |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*` (2,99 / 7,99 / 12,99 / 19,99 / 39,99 CAD) | Pour Stripe |
| `GOOGLE_SERVICE_ACCOUNT`, `GOOGLE_RTDN_TOKEN` | Pour Google Play |
| `TRIALS_PER_IP` (3), `TRIALS_PER_IP_MONTH` (6) | Non (valeurs par défaut) |

## 5. Fonctions (Verify JWT désactivé)
`license`, `admin`, `stripe-webhook`, `store-notifications` : remplacer le code par
`supabase/bundle/<nom>.ts`.

## 6. Vérifications
```
URL=https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license
curl -s "$URL?pubkey"          # ed25519 = cle de license_keys.dart ; sinon 503 explicite
curl -s -X POST $URL -H 'Content-Type: application/json' \
  -d '{"action":"status","device":"02:00:00:00:00:99","secret":"test-secret-1234567890"}'
```
**En-têtes d'adresse IP (limite par adresse)** : dans Supabase > Edge Functions > Logs, vérifier
qu'une requête envoyée avec un faux en-tête `X-Forwarded-For: 1.2.3.4` n'est pas comptée comme
venant de 1.2.3.4 (par exemple : 130 requêtes en une minute avec des valeurs différentes doivent
finir par `429`). Sinon, la limite par adresse n'est pas fiable (les limites par appareil et totales
restent).

Supprimer l'appareil de test ensuite (`"action":"delete"`).

## 7. Branchements externes
Comme DEPLOYMENT_V2.md, section 6 (webhook Stripe et 9 événements, notifications Apple V2,
Pub/Sub Google).

## 8. Compilations et essais
La CI compile après l'étape 2. Puis RELEASE_CHECKLIST_V3_1.md.

## Vérifier soi-même le code
```
bash tool/verify.sh      # tous les tests, rapport dans test-results/RESULTATS.md (avec le commit)
```
