# Journal des changements V3.1

Commit du code : `7a6fae1`. Prix, quatre langues de l'app et toutes les plateformes conservés.

| Fichier | Changement | Test |
|---|---|---|
| `lib/services/device_identity.dart` (nouveau) | Identité dans le stockage sécurisé du système, migration, relecture, mode dégradé signalé sans écriture en clair. | `test/device_identity_test.dart` |
| `lib/services/license.dart` | Utilise l'identité sécurisée ; envoie l'indice d'installation ; lit `trialNote`. | `test/license_service_test.dart` |
| `lib/services/install_hint.dart` (nouveau), `android/.../MainActivity.kt` | Empreinte SHA-256 d'ANDROID_ID, MachineGuid ou UUID du Mac (canal `streamflow/device`). | Analyse + compilation de contrôle (CI) |
| `lib/ui/subscription_screen.dart`, `lib/l10n/strings.dart` | Messages : stockage sécurisé en panne, essai déjà utilisé, limite du réseau (4 langues). | `test/translations_test.dart` |
| `lib/services/home_auth.dart` (nouveau), `lib/services/home_recorder.dart`, `lib/ui/recordings_screen.dart` | Jetons de fichier, réseau local seulement, code hors des adresses. | `test/home_auth_test.dart`, `test/home_recorder_test.dart` |
| `lib/player/diagnostics.dart`, `lib/ui/widgets/diagnostic_sheet.dart` | Cause probable affichée et dans le rapport. | `test/diagnostics_test.dart` |
| `supabase/functions/_shared/security.ts` | Clé privée obligatoire, erreurs explicites, contrôle de la clé publique. | `supabase/tests/v3_test.ts` |
| `supabase/functions/_shared/common.ts` | `decideSubscription` pure ; règle « abonnement terminé ne touche pas une licence étrangère ». | `supabase/tests/payments_test.ts` |
| `supabase/functions/license/index.ts` | `redeem_and_grant`, limites de requêtes, indice d'installation, essais par réseau sur 30 jours, 503 explicite sans clé. | `deno check`, tests SQL |
| `supabase/functions/admin/index.ts` | Statistiques par vues, pagination, limites, transfert de licence. | `deno check`, tests SQL, portail |
| `supabase/functions/stripe-webhook/index.ts` | Contestations enregistrées. | `deno check` |
| `supabase/migrations/20261204000000_v3_1.sql` (nouveau) | `trial_note`, `stripe_disputes`, `rate_limits` + `hit_rate_limit`, `redeem_and_grant`, 4 vues, index. Rejouable, rien de supprimé. | `tool/test_db.sh` (migrations appliquées 2 fois) |
| `docs/admin/index.html` | Nouveaux indicateurs, revenus par système, pagination, transfert, déconnexion partout, sans émojis. | `tool/test_portal.js` |
| `tv/js/diag.js` (nouveau), `tv/js/player.js`, `tv/js/app.js`, `tv/index.html`, `tv/js/i18n.js`, `tv/css/app.css`, `tv/js/home.js` | Recherche, pays favoris, diagnostic, arrêt intelligent, messages par cause, lecture d'enregistrement par jeton. | `tv/test/nav.test.js` |
| `tv/test/license.test.js`, `test/license_token_test.dart` | Jetons de test refaits avec la clé de test obligatoire. | 18 et 5 tests |
| `tool/test_db.sh`, `tool/verify.sh`, `tool/test_portal.js` (nouveaux) | PostgreSQL réel, rapport traçable, test du portail. | Eux-mêmes |
| `.github/workflows/build.yml` | Navigation télé et PostgreSQL réel dans le job « Serveur ». | CI |
| `CONFIDENTIALITE.md`, `docs/confidentialite.html` | Empreinte IP 30 jours (compteurs 1 jour), empreinte d'installation. | Revue |
