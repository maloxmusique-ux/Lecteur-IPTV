# Déploiement V3

Remplace DEPLOYMENT_V2.md. Rien n'a été déployé ni publié pendant la V3. L'ordre compte :
la clé publique doit être dans l'app **et** la clé privée dans Supabase avant toute vente.

## 0. Sauvegarde

Supabase > Database > Backups : vérifier une sauvegarde du jour (ou exporter en CSV `devices`,
`licenses`, `payments`, `promo_codes`, `redemptions`, `payments_archive`). Les migrations V2 et V3
n'ajoutent que des tables et une colonne ; elles ne suppriment ni ne modifient aucune donnée.

## 1. Clés des licences (sur le Mac, dans le dossier du projet)

```
cd ~/Developer/Canalix
git pull
bash tool/generate_license_keys.sh
```
- La clé privée est écrite dans `~/Documents/Canalix-cle-licence-PRIVEE.txt`, sans s'afficher.
- La clé publique est ajoutée à `lib/config/license_keys.dart` et `tv/js/config.js`.
- Le script finit par `Configuration de production OK`.

Puis :
```
git add lib/config/license_keys.dart tv/js/config.js
git commit -m "Cle publique des licences"
git push
```
(La clé publique n'est pas secrète. Le fichier privé, lui, ne doit jamais être ajouté.)

## 2. Base de données (Supabase > SQL editor)

Dans l'ordre, coller puis exécuter :
1. `supabase/migrations/20261201000000_securite_v2.sql`
2. `supabase/migrations/20261203000000_securite_v3.sql`

Contrôle : `select count(*) from admin_totp_used;` répond 0.

## 3. Secrets (Supabase > Edge Functions > Secrets), saisis par Léandre

| Secret | Obligatoire | Valeur |
|---|---|---|
| `LICENSE_ED25519_PRIVATE_KEY` | Oui | Dernière ligne du fichier privé de l'étape 1 |
| `ADMIN_PASSWORD` | Oui | 10 caractères minimum |
| `ADMIN_TOTP_SECRET` | Conseillé | Secret base32 de l'app d'authentification |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Pour Stripe | Tableau de bord Stripe |
| `STRIPE_PRICE_MONTHLY`, `_QUARTERLY`, `_SEMIANNUAL`, `_YEARLY`, `_LIFETIME` | Pour Stripe | Identifiants des prix : 2,99 $ /1 mois, 7,99 $ /3 mois, 12,99 $ /6 mois, 19,99 $ /12 mois (ou 1 an), 39,99 $ une fois, en CAD. Le serveur refuse un prix différent. |
| `GOOGLE_SERVICE_ACCOUNT`, `GOOGLE_RTDN_TOKEN` | Pour Google Play | JSON du compte de service ; jeton au hasard |
| `APPLE_ACCEPT_SANDBOX` | Non | `0` pour refuser les achats de test après la publication |

## 4. Fonctions (Supabase > Edge Functions, Verify JWT désactivé)

Remplacer tout le code de chacune par le fichier correspondant :

| Fonction | Fichier |
|---|---|
| `license` | `supabase/bundle/license.ts` |
| `admin` | `supabase/bundle/admin.ts` |
| `stripe-webhook` | `supabase/bundle/stripe-webhook.ts` |
| `store-notifications` (à créer) | `supabase/bundle/store-notifications.ts` |

## 5. Vérification de la clé

```
curl https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license?pubkey
```
La valeur `ed25519` doit être **exactement** celle de `lib/config/license_keys.dart`. Sinon,
`LICENSE_ED25519_PRIVATE_KEY` est mal copiée : aucune licence ne sera acceptée.

Puis un appareil de test :
```
curl -s -X POST https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license \
  -H 'Content-Type: application/json' \
  -d '{"action":"status","device":"02:00:00:00:00:99","secret":"test-secret-1234567890"}'
```
La réponse contient `token` et `serverTime`. Supprimer ensuite l'appareil de test (`"action":"delete"`).

## 6. Branchements externes

Identiques à DEPLOYMENT_V2.md, section 6 (webhook Stripe et ses 9 événements, notifications
App Store V2 en production et Sandbox, Pub/Sub Google avec `?store=google&k=<GOOGLE_RTDN_TOKEN>`,
compte de service invité dans la Play Console).

## 7. Compilations

Après l'étape 1, la CI recompile tout (les compilations de production passent le contrôle).
Sur le Mac, pour l'iPhone : `flutter build ios --release` puis installation (Xcode ou
`xcrun devicectl`).

## 8. Publication

Seulement après RELEASE_CHECKLIST_V3.md entièrement cochée.
