# Déploiement V2

> Document de la V2, remplacé par la V3 (voir AUDIT_V3.md et les fichiers *_V3.md). Certaines affirmations ci-dessous étaient fausses tant que la clé publique manquait.


Rien n'est publié automatiquement dans les boutiques. La CI fabrique des fichiers de test
(pré-version « Dernière version ») ; la publication reste manuelle.

## 1. Sauvegarde avant migration

Supabase > Database > Backups : vérifier qu'une sauvegarde du jour existe (plan gratuit :
sauvegarde quotidienne gardée 7 jours ; sinon exporter les tables `devices`, `licenses`,
`payments`, `promo_codes`, `redemptions`, `payments_archive` en CSV depuis le Table editor).
La migration V2 ne supprime ni ne modifie aucune donnée existante (ajouts seulement).

## 2. Base de données

SQL editor > coller `supabase/migrations/20261201000000_securite_v2.sql` > Run.
Contrôle : `select count(*) from stripe_events;` répond 0 sans erreur.

## 3. Fonctions (Edge Functions, éditeur du tableau de bord)

Pour chaque fonction : ouvrir l'éditeur, remplacer tout le code par le fichier du dossier
`supabase/bundle/`, Deploy. **Verify JWT : désactivé** pour les quatre.

| Fonction | Fichier |
|---|---|
| `license` | `supabase/bundle/license.ts` |
| `admin` | `supabase/bundle/admin.ts` |
| `stripe-webhook` | `supabase/bundle/stripe-webhook.ts` |
| `store-notifications` (nouvelle) | `supabase/bundle/store-notifications.ts` |

Après une modification des sources : `python3 supabase/bundle/build.py` (la CI le vérifie).

## 4. Secrets (Edge Functions > Secrets), à saisir par Léandre

1. `ADMIN_PASSWORD` : 10 caractères minimum. **Obligatoire** : sans lui le portail répond 503.
2. `LICENSE_SIGNING_SECRET` : conseillé, à créer **avant** l'étape 5 (une longue suite
   aléatoire, par exemple 48 caractères d'un gestionnaire de mots de passe). Sans lui, la clé
   de licence dépend de la clé service_role.
3. `ADMIN_TOTP_SECRET` : conseillé (base32, ajouté dans une app d'authentification).
4. Stripe : `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY`,
   `STRIPE_PRICE_QUARTERLY`, `STRIPE_PRICE_SEMIANNUAL`, `STRIPE_PRICE_YEARLY`,
   `STRIPE_PRICE_LIFETIME`, et `STRIPE_TAX=1` si Stripe Tax est activé.
5. Google : `GOOGLE_SERVICE_ACCOUNT` (JSON) et `GOOGLE_RTDN_TOKEN`.

## 5. Clé publique des licences

```
curl https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license?pubkey
```
Inscrire la valeur `ed25519` dans :
- `lib/config/brand.dart` : `licensePubKey` (`defaultValue`) ;
- `tv/js/config.js` : `licensePubKey`.
Puis pousser sur `main` : la CI recompile tout. Tant que ce n'est pas fait, les licences ne
sont pas vérifiées par l'app.

## 6. Branchements externes

| Service | Où | Valeur |
|---|---|---|
| Stripe | Developers > Webhooks | `https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/stripe-webhook` ; événements : `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded`, `charge.dispute.created` |
| App Store Connect | App > App Information > App Store Server Notifications (V2), Production et Sandbox | `https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/store-notifications?store=apple` |
| Google Cloud Pub/Sub + Play Console | Sujet Pub/Sub, abonnement « push », puis Monétisation > Notifications en temps réel | `https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/store-notifications?store=google&k=<GOOGLE_RTDN_TOKEN>` |
| Google Play Console | Utilisateurs et autorisations : inviter le compte de service avec « Voir les données financières » et « Gérer les commandes » | Adresse courriel du compte de service |

## 7. Vérifications après déploiement

```
# statut d'un appareil de test (identifiant aléatoire, secret de 16+ caractères)
curl -s -X POST .../functions/v1/license -H 'Content-Type: application/json' \
  -d '{"action":"status","device":"02:00:00:00:00:99","secret":"test-secret-1234567890"}'
# doit contenir "token" et "serverTime"
curl -s .../functions/v1/license?pubkey
curl -s -X POST .../functions/v1/admin -d '{"action":"stats"}'   # doit répondre 401 session
```
Puis supprimer l'appareil de test (`"action":"delete"`).

## 8. Publication

- App Store / Mac App Store : téléverser depuis Xcode (compte de Danielle), TestFlight, puis
  soumission. Produits `canalix_monthly`, `canalix_quarterly`, `canalix_semiannual`,
  `canalix_yearly`, `canalix_lifetime` aux prix 2,99 / 7,99 / 12,99 / 19,99 / 39,99 $ CA.
- Google Play : fichier `Canalix-googleplay.aab` de la CI (clé de signature dans les secrets
  GitHub, jamais dans le dépôt), test fermé 12 testeurs pendant 14 jours, puis production.
- Samsung / LG : comptes vendeurs à créer, paquets de la CI.

## Configurations encore nécessaires

- [ ] Migration V2 et 4 fonctions sur Supabase
- [ ] `ADMIN_PASSWORD` (et conseillés : `LICENSE_SIGNING_SECRET`, `ADMIN_TOTP_SECRET`)
- [ ] Clé publique dans l'app et la télé
- [ ] Compte Stripe, prix, webhook
- [ ] App Store Connect (compte de Danielle), produits, notifications
- [ ] Google Play : compte de service, Pub/Sub, 12 testeurs
- [ ] Nom légal de l'éditeur dans `lib/config/brand.dart` (`publisher`)
- [ ] Comptes vendeurs Samsung et LG

## Étapes manuelles (ne peuvent pas être faites par Claude)

- Saisir les mots de passe et secrets (jamais dans la conversation).
- Accepter les contrats Apple, Google, Stripe, Samsung, LG.
- Signer avec les certificats (Apple, keystore Android, Samsung).
- Publier une version en production.
