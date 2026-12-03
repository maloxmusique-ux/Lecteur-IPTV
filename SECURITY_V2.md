# Sécurité Canalix V2

> Document de la V2, remplacé par la V3 (voir AUDIT_V3.md et les fichiers *_V3.md). Certaines affirmations ci-dessous étaient fausses tant que la clé publique manquait.


## Vue d'ensemble

```
App / télé ──(identifiant + secret)──> fonction license ──> base Supabase
     ^                                    │
     └──── licence signée Ed25519 <───────┘
Stripe ──(signature)──> stripe-webhook
Apple / Google ──(JWS signé / Pub/Sub)──> store-notifications
Portail ──(mot de passe + code, puis session)──> admin
```

Seule la fonction serveur lit et écrit la base (clé service_role). Les rôles `anon` et
`authenticated` n'ont aucun droit sur aucune table ni sur `redeem_code` (vérifié par test).

## Licences

- **Identifiant d'appareil** : 6 octets aléatoires avec le bit « adresse locale », au format
  d'une adresse MAC mais jamais celle d'un matériel. Présenté comme « identifiant d'appareil ».
- **Secret** : 24 octets aléatoires, seule une empreinte SHA-256 est sur le serveur.
- **Licence signée** : `{ d: appareil, s: statut, p: forfait, e: fin, t: fin d'essai, iat }`
  signée en Ed25519. Clé privée dérivée par HKDF de la clé service_role (jamais stockée ni
  exposée) ; clé publique lisible à `GET .../license?pubkey` et à inscrire dans l'app.
  Changer la clé service_role change la clé de licence : il faut alors republier l'app.
- **Hors ligne** : 7 jours au plus après la dernière vérification, puis « connecte-toi à
  Internet ». Une heure d'appareil reculée de plus d'une heure déclenche la même demande.
- **Révocation** : remboursement, contestation, retrait par le portail ou fin d'abonnement
  prennent effet à la prochaine vérification (toutes les 30 min en ligne, 7 jours au plus
  hors ligne).
- **Un appareil par forfait**. Achat App Store / Google Play : transfert vers un autre
  appareil 3 fois par 30 jours au plus.

## Essai gratuit

- Un identifiant ne recommence jamais son essai (empreinte gardée même après suppression).
- 5 nouveaux essais par adresse IP par 24 h (empreinte HMAC de l'IP, gardée 48 h).
- Limite connue : effacer les données de l'app ou la réinstaller crée un nouvel identifiant.
  Le serveur le limite par IP ; hors ligne, l'app donne un essai local de 7 jours.

## Paiements

### Stripe
- Signature obligatoire (`STRIPE_WEBHOOK_SECRET`), sinon 500 et rien n'est traité.
- Idempotence : `stripe_events.id`.
- Accès à vie seulement si `payment_status = paid` (sinon attente de
  `checkout.session.async_payment_succeeded`).
- Échec de renouvellement : 3 jours de grâce après la période payée.
- Remboursement complet ou contestation : accès Stripe retiré, abonnement arrêté.
  Remboursement partiel : accès gardé, montant négatif enregistré.
- Changement de forfait : l'ancien abonnement est arrêté. Achat à vie : l'abonnement en cours
  est arrêté. Abonnement acheté par erreur sur un appareil déjà à vie : arrêté et remboursé.
- Paiement Stripe refusé si un abonnement App Store / Google Play se renouvelle déjà.

### Apple
- Transaction StoreKit 2 (`jwsRepresentation`) envoyée par l'app ; le serveur vérifie la
  chaîne x5c jusqu'à Apple Root CA G3 (empreinte SHA-256 figée), les extensions Apple, les
  dates, la signature ES256, l'identifiant de l'app et le produit.
- Notifications V2 : même vérification ; renouvellement, délai de grâce, fin, remboursement
  (`revocationDate`), arrêt du renouvellement.
- Achats « Sandbox » acceptés (nécessaire pour la vérification d'Apple), marqués comme test.

### Google
- Jeton d'achat relu avec la Google Play Developer API (compte de service).
- Notifications RTDN : le message ne sert que de signal, l'état est toujours relu chez Google.
  Protection supplémentaire optionnelle : `?k=GOOGLE_RTDN_TOKEN`.

## Codes cadeaux

`redeem_code` (SQL) : vérifie le code, inscrit l'utilisation (unique par appareil) et
incrémente le compteur dans la même transaction. Impossible de dépasser `max_uses`.

## Portail

- Mot de passe `ADMIN_PASSWORD` (10 caractères minimum, secret Supabase), comparé en temps
  constant ; jamais stocké dans le portail.
- Code à 6 chiffres (TOTP) si le secret `ADMIN_TOTP_SECRET` existe (base32, appli
  d'authentification).
- Blocage : 10 échecs en 15 min par adresse, 50 au total.
- Session HMAC de 12 h, liée au mot de passe : changer le mot de passe déconnecte tout.
- Journal de chaque action (2 ans), tentatives (30 jours).

## Lecteur

- Aucun identifiant IPTV dans les rapports et journaux (`redact`).
- DRM détectée et signalée, jamais contournée.
- Le diagnostic n'ouvre pas de 2e connexion pendant une lecture.

## Secrets à configurer (Supabase > Edge Functions > Secrets)

| Secret | Obligatoire | Rôle |
|---|---|---|
| `ADMIN_PASSWORD` | Oui | Portail (10 caractères minimum). À saisir par Léandre. |
| `ADMIN_TOTP_SECRET` | Conseillé | Code à 6 chiffres du portail. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*` | Pour Stripe | Paiements directs. |
| `GOOGLE_SERVICE_ACCOUNT` | Pour Google Play | JSON du compte de service. |
| `GOOGLE_RTDN_TOKEN` | Conseillé | Protège l'adresse des notifications Google. |
| `APPLE_BUNDLE_ID`, `GOOGLE_PACKAGE` | Non | Par défaut `com.canalixtv.player` et `com.canalixtv.app`. |

Ne jamais mettre `APPLE_ROOT_SHA256_TEST` en production : il ne sert qu'aux tests.

## Risques restants

1. Clé publique pas encore inscrite : tant qu'elle manque, l'app accepte les réponses non signées.
2. Essai local après réinstallation hors ligne.
3. Clé de licence liée à la clé service_role (une rotation demande une mise à jour de l'app).
   Pour l'éviter : définir `LICENSE_SIGNING_SECRET` avant la première publication.
4. Une app modifiée (ingénierie inverse) peut toujours ignorer la licence ; la signature
   empêche seulement de tricher sans modifier l'app.
