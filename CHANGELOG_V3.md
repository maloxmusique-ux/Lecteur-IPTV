# Journal des changements V3

« Testé » = tests automatiques dans l'environnement de développement (Linux) et la CI.
Aucun test sur appareil réel pour la V3.

## Licences (critique)

| Fichier | Problème | Correction | Test | Résultat |
|---|---|---|---|---|
| `lib/config/brand.dart` | Mode test déduit d'une adresse vide ; clé publique vide = vérification désactivée. | `testMode` seulement par `--dart-define=CANALIX_TEST_MODE=true` ; `licensePubKeys` (liste) ; `securityConfigured`. | `test/license_service_test.dart` | 16/16 |
| `lib/config/license_keys.dart` (nouveau) | Pas d'endroit contrôlé pour les clés. | Liste des clés publiques, remplie par `tool/generate_license_keys.sh`. | `tool/check_release_config.py` | Refuse tant que vide |
| `lib/services/license_token.dart` | Une seule clé ; `r` et `k` ignorés. | Plusieurs clés (rotation), signature de 64 octets, `iat` obligatoire, `renews`, `keyId`. | `test/license_token_test.dart`, `test/license_service_test.dart` | Réussi |
| `lib/services/license.dart` | Réponses et cache non signés acceptés ; hors ligne calculé sur une date locale ; grâce prise dans le cache ; achat Google cru localement. | Toute licence signée hors mode test ; sans clé : aucun accès (`build_config`) et aucun appel ; hors ligne sur `iat` signé ; grâce signée ; rejeu d'une licence plus ancienne refusé ; achat jamais cru sans le serveur. Client HTTP et clés injectables pour les tests. | `test/license_service_test.dart` | 16/16 |
| `lib/ui/subscription_screen.dart`, `lib/l10n/strings.dart` | Pas de message pour ces cas. | « Version mal configurée », « achat pas encore vérifié ». | `test/translations_test.dart` | Réussi |
| `tv/js/license.js`, `tv/js/config.js`, `tv/js/app.js`, `tv/js/i18n.js` | Même faille sur Samsung et LG. | `testMode` explicite, `licensePubKeys`, fermeture sans clé ou sans tweetnacl, `iat` signé, `r` signé, rejeu refusé. | `tv/test/license.test.js` | 18/18 |
| `tool/check_release_config.py` (nouveau) | Production compilable sans clé. | Échec si aucune clé, clé invalide, clés différentes app/télé, télé en mode test. | Cas positif et négatif (CI) | Réussi |
| `tool/generate_license_keys.sh` (nouveau) | Aucune procédure de clés. | Paire Ed25519 sur le Mac ; clé privée dans `~/Documents/Canalix-cle-licence-PRIVEE.txt` (droits 600, jamais affichée) ; clé publique ajoutée au code. | Essai dans un dossier temporaire : clé publique identique à celle calculée par le serveur ; refus d'écraser. | Réussi |
| `.github/workflows/build.yml`, `tv/build.sh` | Idem. | Contrôle avant chaque compilation de production ; job « Compilation de contrôle » (mode test, non publiée). | CI | Voir TEST_REPORT_V3 |

## Serveur

| Fichier | Problème | Correction | Test | Résultat |
|---|---|---|---|---|
| `supabase/functions/_shared/security.ts` | IP falsifiable ; clé liée à service_role ; pas d'identifiant de clé ; TOTP rejouable ; sessions non révocables. | `clientIp` ; `LICENSE_ED25519_PRIVATE_KEY` ; `k` signé ; `totpStep` ; `iat` de session et `revokedBefore`. | `supabase/tests/v3_test.ts` | 8/8 |
| `supabase/functions/_shared/common.ts` | Grâce `past_due` recalculée à chaque relance. | `graceEnd` depuis le début de la période impayée ; `PLAN_CENTS`. | `v3_test.ts` | Réussi |
| `supabase/functions/license/index.ts` | Prix Stripe non vérifiés ; `r` absent ; `kid` absent. | `checkStripePrice` (montant, CAD, période) ; `r` ; `?pubkey` renvoie `kid`. | `deno check` | OK (Stripe réel non testé) |
| `supabase/functions/stripe-webhook/index.ts` | Idempotence non atomique. | Réservation de l'événement avant traitement, libérée si erreur. | `deno check` | OK (Stripe réel non testé) |
| `supabase/functions/admin/index.ts`, `docs/admin/index.html` | TOTP rejouable, pas de déconnexion serveur. | `admin_totp_used`, action `logout` (« Se déconnecter partout »). | `deno check`, portail en démo 375 px et 1280 px sans erreur | OK |
| `supabase/functions/_shared/stores.ts` | Sandbox toujours accepté. | `APPLE_ACCEPT_SANDBOX=0` pour refuser. | `deno check` | OK |
| `supabase/migrations/20261203000000_securite_v3.sql` (nouveau) | | Tables `admin_totp_used`, `admin_state`, RLS, droits. | `supabase/tests/sql_test.ts` (migrations rejouées 2 fois, aucun droit anon) | Réussi |

## Lecteur et qualité

| Fichier | Problème | Correction | Test | Résultat |
|---|---|---|---|---|
| `lib/player/diagnostics.dart`, `lib/player/player_engine.dart`, `lib/ui/player_screen.dart` | Tentatives sans fin (DRM, 403). | `retryDelay`, `gaveUp`, `retryNow`, message et bouton « Réessayer ». | `test/diagnostics_test.dart` | 12/12 |
| `test/translations_test.dart` (nouveau) | Aucune garde contre une traduction manquante. | 4 langues, paramètres, clés utilisées, télé FR/EN. | Lui-même | 3/3 |

Prix inchangés : 2,99, 7,99, 12,99, 19,99, 39,99 $ CA (vérifié par test entre l'app et le serveur).
