# Mise en place de l'administrateur unique

## État au 4 décembre 2026 (fait par Claude avec le compte danielledeborak, rôle Developer)
- Migrations 1 à 5 appliquées, plus `20261207000000_secrets_vault.sql`.
- Secrets dans **Supabase Vault** (le rôle Developer ne peut pas utiliser Edge Functions > Secrets) :
  `LICENSE_ED25519_PRIVATE_KEY` (copiée du Mac par le presse-papiers, jamais affichée),
  `LICENSE_ED25519_PUBLIC_KEY`, `ADMIN_EMAIL` = dofileandre16@gmail.com. Les fonctions lisent
  d'abord les secrets des fonctions, puis Vault (`supabase/functions/_shared/secrets.ts`).
- Fonctions `license`, `admin`, `stripe-webhook` mises à jour et `store-notifications` créée
  (Verify JWT désactivé). Contrôle : `?pubkey` renvoie la clé de `license_keys.dart`.
- Invitation envoyée à dofileandre16@gmail.com.
- **Pas fait (rôle Developer refusé)** : « Allow new users to sign up » reste activé. Sans danger pour
  l'administration (accès par UUID et courriel ADMIN_EMAIL vérifié), mais à désactiver par le
  propriétaire. TOTP est déjà activé.

## Première connexion de l'administrateur
1. Ouvre le courriel d'invitation de Supabase et **copie le lien** (ou ouvre-le : la page
   « localhost » ne s'affiche pas, c'est normal, copie alors l'adresse de la barre).
2. Canalix > Réglages > À propos > 10 appuis sur le logo > « Première connexion (lien d'invitation) ».
3. Courriel, lien collé, nouveau mot de passe (12 caractères ou plus) deux fois.
4. Code QR dans ton app d'authentification, code à 6 chiffres, puis **Initialiser**.

---

## Procédure d'origine

**Rien de ceci n'a été fait.** Je n'ai pas accès au projet Supabase de Canalix depuis cette session
(seulement à tes projets « runish » et « jevis »), et ton adresse courriel n'a pas encore été
fournie. Fais ces étapes dans l'ordre, une seule fois. L'ancienne page web « Canalix Admin » marche
jusqu'à l'étape 6 (déploiement de la nouvelle fonction `admin`) : fais les étapes 6 et 7 à la suite.

## 1. Sauvegarde
Supabase > Database > Backups : sauvegarde du jour.

## 2. Migrations (SQL Editor), dans l'ordre
Si ce n'est pas déjà fait (DEPLOYMENT_V3_2.md) :
1. `20261201000000_securite_v2.sql`
2. `20261203000000_securite_v3.sql`
3. `20261204000000_v3_1.sql`
4. `20261205000000_v3_2.sql`

Puis la nouvelle :

5. `20261206000000_admin_unique.sql`

Elle n'ajoute qu'une table et des fonctions, et ne touche à aucune donnée.
Contrôle : `select count(*) from admin_identity;` = 0.

## 3. Réglages d'authentification (Authentication)
- Sign In / Providers > Email : activé ; **Confirm email : activé**.
- **Allow new users to sign up : désactivé**.
- Multi-Factor > **TOTP : activé** (Enabled).

## 4. Ton compte
Authentication > Users > **Add user > Send invitation** avec ton adresse. Ouvre le lien reçu,
choisis un mot de passe long et unique. L'adresse est alors vérifiée.
(Ou « Create new user » avec « Auto Confirm User », si tu préfères. Ton adresse doit quand même
t'appartenir.)

## 5. Secrets (Edge Functions > Secrets)
- Ajouter `ADMIN_EMAIL` = ton adresse (exactement celle du compte).
- `ADMIN_PASSWORD` et `ADMIN_TOTP_SECRET` ne servent plus : tu pourras les supprimer après l'étape 7.

## 6. Fonction `admin`
Edge Functions > `admin` : remplacer le code par `supabase/bundle/admin.ts`. Verify JWT reste désactivé.

## 7. Initialisation (dans Canalix)
Il faut une version de Canalix avec la V3.2 : un essai sur ton iPhone suffit, compilé en mode
profil sur ton Mac.
1. Réglages > À propos > 10 appuis sur le logo.
2. Courriel et mot de passe.
3. Premier passage : code QR à scanner avec ton app d'authentification, puis le code à 6 chiffres.
4. Écran « Initialisation de l'administrateur » > **Initialiser**.
5. Le tableau de bord s'ouvre. Onglet Journal : « Administrateur initialisé ».

Contrôle SQL : `select user_id, email, initialized_at from admin_identity;` = une ligne avec ton UUID.
Une 2e initialisation est refusée par le serveur (409), même depuis ton compte.

## 8. Retirer l'ancienne page web
Après l'étape 7 seulement : fusionner sur `main`. GitHub Pages retire alors `/admin/`. Ensuite,
supprimer les secrets `ADMIN_PASSWORD` et `ADMIN_TOTP_SECRET`, et retirer l'icône « Canalix Admin »
de l'écran d'accueil de ton téléphone si tu l'avais ajoutée.

## Ce que je ne fais pas sans toi
Je ne lance pas l'initialisation : elle se fait avec ton compte, ton mot de passe et ton TOTP, que
je ne dois jamais voir. Si tu me redonnes accès au projet Supabase de Canalix, je peux faire les
étapes 1 à 3, 5 et 6 avec ton accord, sauf la valeur des secrets que tu tapes toi-même.
