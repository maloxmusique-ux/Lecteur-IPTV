# Administration intégrée à Canalix (V3.2)

Il n'y a plus qu'une application : **Canalix**. L'administration est un espace caché de cette app,
réservé à un seul compte vérifié par le serveur.

## Ce qui a été supprimé

| Élément | Détail |
|---|---|
| `docs/admin/index.html` | Page web « Canalix Admin » (portail), publiée sur GitHub Pages |
| `docs/admin/manifest.json`, `docs/admin/icon.png` | Ce qui permettait de l'installer comme une app sur l'écran d'accueil |
| `tool/test_portal.js` | Test Playwright de cette page |
| Connexion par mot de passe partagé | Action `login` de la fonction `admin` (secret `ADMIN_PASSWORD`, TOTP du serveur, session maison) |

Il n'y avait pas d'autre projet compilé, de processus de compilation séparé ni de lien dans le site
public, l'aide ou la CI. **L'ancienne page reste en ligne tant que ce code n'est pas envoyé sur la
branche `main`** (GitHub Pages publie `docs/` de `main`), et elle continue de marcher avec le
serveur actuel. Elle cesse de fonctionner dès que la nouvelle fonction `admin` est déployée
(ADMIN_SETUP.md, étape 6) : fais les étapes 6 et 7 l'une après l'autre, puis fusionne sur `main`.

Rien n'est supprimé dans Supabase : les tables `admin_attempts`, `admin_audit`, `admin_state` et
`admin_totp_used`, la fonction `admin` et toutes ses actions restent.

## Accès discret

1. Réglages > À propos : **10 appuis rapides sur le logo Canalix** (en moins de 6 secondes).
   - Au doigt sur téléphone et tablette.
   - À la souris sur Mac et Windows.
   - Avec le bouton OK de la télécommande sur Android TV et Fire Stick (le logo peut recevoir le focus).
2. Un écran « Connexion » s'ouvre. Il ne donne accès à rien tout seul.
3. Courriel et mot de passe du compte Supabase Auth, puis code TOTP (ou ajout du TOTP au premier passage).
4. Le serveur vérifie l'UUID du compte. Si ce n'est pas l'administrateur enregistré : « Accès refusé. »
5. Une fois reconnu, une ligne **Administration > Tableau de bord** apparaît dans Réglages, sur
   cet appareil seulement.

Le geste n'est pas une protection, seulement une façon de ne pas montrer de bouton aux clients.
Quelqu'un qui le découvre tombe sur un écran de connexion qui refuse tout compte autre que le tien.

**Samsung et LG** : pas d'administration. Taper un courriel, un mot de passe et un code avec une
télécommande est pénible, et l'app télé n'a pas de stockage sûr pour une session administrateur.
Utilise un téléphone, un ordinateur ou Android TV.

## Les deux espaces

- **Télé** : Canalix normal (chaînes, films, séries, guide, favoris, listes IPTV, enregistrements).
  Ton compte administrateur ne change rien à ta licence d'appareil. Pour regarder sans payer,
  active-toi un accès à vie depuis le tableau de bord (Appareils > ton appareil > Activer > À vie).
- **Administration** : bouton « Télé » en haut pour revenir, ligne « Tableau de bord » dans
  Réglages pour y retourner. Pas de reconnexion : le jeton de renouvellement est gardé dans le
  Trousseau, le Keystore ou DPAPI. Le serveur revérifie quand même chaque appel.

## Fonctions du tableau de bord

| Onglet | Contenu | Action serveur |
|---|---|---|
| Vue d'ensemble | appareils installés et actifs (30 j), essais, essais refusés, suspendus ; accès actifs, payants, renouvelables, à vie, offerts, expirés, codes utilisés ; achats Apple et Google actifs ; revenus Stripe du mois, de l'année, cumulés, ventes à vie, remboursés, contestés ; remboursements Apple et Google ; revenus et appareils par plateforme | `stats` |
| Appareils (les « utilisateurs » : Canalix n'a pas de comptes clients) | recherche, filtres (payants, offerts, expirés, suspendus), pages ; fiche avec historique complet ; activer, changer la date, transférer, retirer, lever la suspension | `devices`, `history`, `grant`, `setExpiry`, `transfer`, `revoke`, `unsuspend` |
| Stripe | paiements et remboursements | `payments` |
| Boutiques | achats App Store et Google Play vérifiés (nouveau) | `store` |
| Codes | création (durée, nombre, personnes par code, note de promotion), liste, désactivation | `createCodes`, `listCodes`, `disableCode` |
| Journal | toutes les actions, connexions et refus | `audit` |
| Technique | compte, initialisation, dernière connexion, heure du serveur, clé de signature, présence des secrets (jamais leur valeur), dernières tentatives | `tech` (nouveau) |

Toutes les fonctions de l'ancien portail sont là. Les montants App Store et Google Play ne sont pas
connus du serveur : le tableau de bord compte les achats et les remboursements, et renvoie aux
consoles pour les montants.

L'administration est en français seulement (un seul administrateur). L'app reste en 4 langues
pour les clients.

## Fichiers

| Fichier | Rôle |
|---|---|
| `lib/admin/admin_session.dart` | Connexion Supabase Auth (REST), TOTP, session, appels au serveur |
| `lib/admin/admin_login_screen.dart` | Écran de connexion, ajout du TOTP, initialisation unique |
| `lib/admin/admin_dashboard.dart` | Tableau de bord |
| `lib/ui/about_screen.dart` | Geste sur le logo |
| `lib/ui/settings_screen.dart` | Ligne « Administration » (administrateur reconnu seulement) |
| `supabase/functions/_shared/admin_auth.ts` | Vérification de chaque appel |
| `supabase/functions/admin/index.ts` | Actions (dont `session`, `initialize`, `store`, `tech`) |
| `supabase/migrations/20261206000000_admin_unique.sql` | Administrateur unique |
