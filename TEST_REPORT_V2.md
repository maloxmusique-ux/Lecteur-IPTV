# Rapport de tests V2

> Document de la V2, remplacé par la V3 (voir AUDIT_V3.md et les fichiers *_V3.md). Certaines affirmations ci-dessous étaient fausses tant que la clé publique manquait.


Date : 2 décembre 2026. Tous ces tests ont été lancés dans l'environnement de développement
(Linux) et, pour les parties marquées, dans GitHub Actions. **Aucun test n'a été fait sur un
appareil réel** (iPhone, Android, télé, Mac, Windows) pendant la V2.

## Résultats

| Suite | Commande | Résultat |
|---|---|---|
| App Flutter, analyse | `flutter analyze` | Aucun problème |
| App Flutter, tests | `flutter test` | 44 réussis, 0 échec |
| Serveur, types | `deno check supabase/functions/*/index.ts supabase/bundle/*.ts` | OK |
| Serveur, tests | `deno test -A supabase/tests/` | 16 réussis, 0 échec |
| Télé, licence | `node tv/test/license.test.js` | 7 réussis, 0 échec |
| CI GitHub, jobs « Analyse et tests », « Serveur », « Télés » | push sur `main` | Réussis (run du 2 décembre) |

## Détail des nouveaux tests

### Serveur (Deno)
- Licence signée vérifiable avec la clé publique ; contenu modifié refusé.
- Clé de licence stable.
- Session du portail : valide ; refusée si modifiée, expirée ou si le mot de passe change.
- TOTP : vecteur officiel RFC 6238, dérive de 30 s acceptée, 2 min refusée.
- Empreinte IP : jamais l'adresse en clair, stable.
- Apple : transaction valide ; remboursement ; délai de grâce et renouvellement ;
  signature modifiée refusée ; autre racine refusée ; mauvaise app et produit inconnu refusés.
- Google sans compte de service : « store_not_configured ».
- Migrations sur PostgreSQL vide (PGlite), deux fois de suite sans erreur.
- `redeem_code` : limite d'utilisations, une fois par appareil, code désactivé ou inconnu
  refusé, aucune trace laissée par un échec.
- Droits : `anon` et `authenticated` sans aucun droit.
- Suppression d'un appareil : achats boutique détachés, pas effacés.

### App (Flutter)
- Interopérabilité : un jeton signé par le vrai code serveur est accepté par l'app ; autre
  appareil, contenu modifié, autre clé, clé vide refusés ; horloge protégée.
- Diagnostic : masquage des identifiants (Xtream, paramètres, user:pass@, messages d'erreur),
  classement des erreurs, MPEG-TS, DRM (HLS et DASH), statistiques mpv, test du serveur avec
  faux serveur (403, page web, HLS principal vers qualité vers segment, DRM), rapport sans
  identifiants.
- Pays d'une catégorie, épinglage, recherche sans accents et à plusieurs mots.
- Enregistrements : chevauchements par source, effacement automatique (désactivé par défaut,
  puis seulement les vieux).

### Télé (Node, code de la télé exécuté tel quel)
- Jamais vérifiée et hors ligne : essai local puis blocage après 7 jours.
- Licence signée valide : accès.
- Réponse falsifiée : refusée.
- Cache modifié à la main : ignoré.
- Hors ligne plus de 7 jours : demande Internet.
- Heure reculée : demande Internet.
- Identifiant jamais une adresse matérielle.

## Non testé (à faire)

| Quoi | Comment |
|---|---|
| Fonctions déployées sur Supabase | Après déploiement : `curl` de `status`, `?pubkey`, portail en vrai. |
| Webhook Stripe | `stripe trigger checkout.session.completed`, `charge.refunded`, `invoice.payment_failed` en mode test. |
| Notifications Apple | Bouton « Request a Test Notification » d'App Store Connect, puis achat Sandbox. |
| Google Play | Achat de test d'un testeur de licence, puis remboursement depuis la Play Console. |
| App sur iPhone, Android, Mac, Windows | Installer la compilation de la CI. |
| Télé Samsung et LG | Installer les paquets de la CI en mode développeur. |
| Match qui saccade | Lancer Diagnostic pendant le match et envoyer le rapport. |
