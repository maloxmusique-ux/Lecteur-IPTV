# Changements V3.2

## Sécurité du serveur
- Limite de requêtes sans contournement : base indisponible = `503 rate_limit_unavailable`
  (licences) ou message 503 (portail). Plus jamais d'autorisation sur erreur.
- Nouveau fichier `supabase/functions/_shared/ratelimit.ts`.
- Migration `20261205000000_v3_2.sql` (ne supprime ni ne modifie aucune donnée) :
  - `admin_grant` : activation manuelle atomique, durées cumulées, accès payant ou à vie jamais remplacé, journal dans la même transaction ;
  - `admin_transfer` : transfert atomique, verrous dans un ordre fixe ;
  - `redeem_and_grant` : un code cadeau ne remplace plus un abonnement payant encore actif ;
  - `device_networks`, `note_device_network`, `admin_unsuspend` : détection des télés copiées et levée de la suspension ;
  - vue `admin_devices` (liste du portail avec suspension et réseaux en 24 h).
- `grantAccess` et `grantBlocker` (non atomiques) supprimés.
- Webhook Stripe : la licence qui porte l'abonnement fait foi (transfert sûr).
- Secret de l'appareil comparé à durée constante.
- Nouveau réglage serveur facultatif `TV_NETWORKS_PER_DAY` (4 par défaut).

## Application
- Coffre des identifiants réécrit (`vault.dart`, nouveau `credential_store.dart`) :
  - plus aucune clé créée dans un fichier ;
  - migration vérifiée de l'ancienne clé vers le trousseau ;
  - jamais d'écriture en clair ;
  - données illisibles conservées et récupérables ;
  - choix « Mémoriser mes identifiants IPTV » (Réglages > Sauvegarde) ;
  - avertissement dans Sources quand la protection n'est pas assurée.
- Relais (VPN) : mêmes règles que les sources.
- Sauvegardes : identifiants illisibles jamais exportés ; restauration vérifiée avant tout effacement.
- Mode test impossible dans une compilation release.
- Message « appareil suspendu » dans Mon abonnement.
- Enregistreur maison : blocage par adresse ; messages distincts (code faux, trop d'essais, enregistreur introuvable).
- Diagnostic du lecteur :
  - images non décodées à temps ;
  - images jetées à l'affichage ;
  - images en retard ;
  - cadence du flux et de l'écran (50 i/s sur 60 Hz) ;
  - entrelacé sans désentrelacement.
- Traductions : 21 nouveaux textes en 4 langues ; « Mode de lecture » au lieu d'un réglage inexistant ; portugais « Configurações ».

## Télé (Samsung, LG)
- Message de télé suspendue, erreurs de jumelage distinctes (code faux, trop d'essais).

## Portail
- Filtre et compteur « Suspendus », bouton « Lever la suspension ».
- Activation et transfert par les fonctions SQL atomiques.
- Avertissement si Stripe ne répond pas pendant un transfert.
- Boutons protégés contre le double clic.

## Outils et documents
- `tool/verify.sh` : commande et date de chaque suite, versions de Playwright et jsdom, limites.
- Politique de confidentialité : l'empreinte d'adresse IP sert aussi à repérer une télé copiée.
- Documents `*_V3_2.md`.

# Changements V3.2, 2e partie : administration intégrée et prix à vie

## Prix
- Accès à vie : **199,00 $ CA**, paiement unique (39,99 $ avant). Autres forfaits inchangés.
- App, télé, serveur et tests mis à jour ensemble. Montants écrits avec la devise (« 199,00 $ CA »).
- Le serveur refuse de vendre l'accès à vie si le prix Stripe configuré n'est pas exactement
  199,00 $ CAD, ponctuel et actif (`priceProblem`).
- Remboursement ou contestation d'un ancien paiement mensuel : n'enlève plus un accès à vie acheté ensuite.
- Documents commerciaux et rentabilité à jour. Voir PAYMENT_PRICING.md.

## Administration
- **Supprimé** : la page web « Canalix Admin » (`docs/admin/`), son test Playwright, et la connexion par mot de passe partagé.
- **Ajouté dans Canalix** :
  - accès discret (10 appuis sur le logo dans À propos) ;
  - connexion Supabase Auth avec TOTP obligatoire ;
  - tableau de bord complet (7 onglets) ;
  - bouton « Télé » pour revenir à l'app sans se déconnecter.
- **Serveur** : chaque appel vérifié (jeton Supabase Auth, UUID enregistré, courriel vérifié, aal2, session ouverte et non révoquée).
- Nouvelles actions `session`, `initialize`, `store` (achats Apple et Google), `tech`.
- Migration `20261206000000_admin_unique.sql` :
  - `admin_identity` (une ligne, RLS) ;
  - `admin_initialize` (une seule fois) ;
  - `admin_authorize` ;
  - `admin_recover` (propriétaire seulement).
- Nouveau secret serveur `ADMIN_EMAIL`. `ADMIN_PASSWORD` et `ADMIN_TOTP_SECRET` ne servent plus.
- Documents : CANALIX_ADMIN_INTEGRATION.md, ADMIN_SECURITY.md, ADMIN_SETUP.md, ADMIN_RECOVERY.md.
