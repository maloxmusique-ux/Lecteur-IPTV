# Sécurité de l'administration (V3.2)

## Principe
L'app ne décide jamais qui est administrateur. Masquer un bouton n'est pas une protection : chaque
appel au tableau de bord est vérifié par le serveur, et les données ne sont lisibles que par lui.

## Ce qui est vérifié à chaque appel (fonction `admin`)
1. **Limite de requêtes** : 120 par minute par adresse, 600 au total. Base indisponible = 503,
   jamais d'accès.
2. **Trop de refus** : 10 refus par adresse ou 50 au total en 15 minutes = 429 pendant 15 minutes.
3. **Jeton Supabase Auth** (`Authorization: Bearer`), validé par Supabase Auth (`getUser`) :
   signature, expiration, compte existant. Le compte renvoyé doit être celui du jeton.
4. **Courriel vérifié** (`email_confirmed_at`).
5. **TOTP** : jeton de niveau `aal2` (obtenu avec le code à 6 chiffres).
6. **Base** (`admin_authorize`, fonction SQL) :
   - l'UUID est celui enregistré dans `admin_identity` ;
   - le compte a toujours un courriel vérifié et un TOTP vérifié ;
   - la session existe encore chez Supabase Auth, au niveau `aal2` ;
   - le jeton a été émis après la dernière révocation (« Se déconnecter »).
7. Toute erreur à une étape = refus. Refus journalisé (`admin_refused`) sans détail utile à un intrus.

**Ne comptent jamais** : un courriel écrit dans le profil (`user_metadata`), un rôle ajouté dans
le jeton ou le profil, un champ de la requête, le code de l'app. Seul l'UUID enregistré compte
(testé : un 2e compte avec le même courriel est refusé).

## Un seul administrateur
- `admin_identity` : une seule ligne possible (clé primaire `singleton = true`), UUID unique.
- **RLS activée sans aucune politique** : `anon` et `authenticated` n'ont aucun accès.
- `service_role` (les fonctions serveur) peut seulement **lire**. Insertion, modification et
  suppression lui sont retirées (testé).
- Un déclencheur refuse toute modification ou suppression, sauf dans `admin_recover`.
- `admin_initialize` : verrou de table, refus si une ligne existe déjà. 10 essais simultanés = 1 seul succès (testé).
- `admin_recover` : exécutable **seulement** par le propriétaire du projet (rôle `postgres`, éditeur
  SQL du tableau de bord Supabase), jamais par l'app ni par les fonctions (ADMIN_RECOVERY.md).

## Initialisation unique
- Le courriel prévu est le secret serveur `ADMIN_EMAIL`, jamais dans l'app.
- Il faut : un jeton valide, le courriel égal à `ADMIN_EMAIL`, un courriel vérifié, un TOTP vérifié et une session `aal2`.
- Ensuite : verrouillée. Toute nouvelle tentative = 409 et ligne `admin_init_refused` au journal.
- Avant l'initialisation, seul le compte prévu apprend qu'il peut initialiser ; les autres reçoivent « Accès refusé. ».

## Données des clients
- Statistiques, revenus, journaux, licences, codes, appareils :
  - lisibles seulement par `service_role` (RLS sans politique pour les clients) ;
  - servis seulement par la fonction `admin` après vérification.
- Les apps des clients n'utilisent que la fonction `license` (leur propre appareil, avec leur secret).

## Sessions
- Jeton d'accès en mémoire ; jeton de renouvellement dans le Trousseau, le Keystore ou DPAPI, enregistré seulement après la reconnaissance par le serveur.
- Stockage sécurisé en panne : session en mémoire seulement (onglet Technique).
- **Se déconnecter** :
  - le serveur écrit une date de révocation (tous les jetons émis avant sont refusés) ;
  - il ferme toutes les sessions Supabase Auth du compte (`signOut global`) ;
  - l'app appelle `/auth/v1/logout?scope=global` puis efface sa copie locale.
- Testé : après la déconnexion, une copie de l'ancienne session est refusée.

## Journal
`admin_audit` :
- connexions (`login`), refus (`admin_refused`), déconnexions ;
- initialisation, tentative de nouvelle initialisation, récupération ;
- toutes les actions qui modifient quelque chose (activer, date, retirer, transférer, codes, suspension, remboursement gardé ou à examiner).

Gardé 2 ans. Tentatives (`admin_attempts`) gardées 30 jours.

## Ce qui reste à faire chez Supabase (propriétaire)
- **Désactiver les inscriptions publiques** (Authentication > Sign In / Providers > « Allow new
  users to sign up » : non). Même activées, un nouveau compte ne serait jamais administrateur ;
  les désactiver évite des comptes inutiles.
- Garder la confirmation des courriels activée.
- Mot de passe du compte : long et unique (gestionnaire de mots de passe).

## Limites
- Quelqu'un qui contrôle ton téléphone déverrouillé (et ton app TOTP) peut agir comme toi : c'est vrai de tout compte.
- Le propriétaire du projet Supabase (accès au tableau de bord) a tous les droits par définition :
  protège ce compte Supabase avec le MFA (Account > Security).
- Le geste discret peut être découvert ; il ne donne accès qu'à l'écran de connexion.
