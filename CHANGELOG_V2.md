# Journal des changements V2

Pour chaque changement : fichier, problème, solution, test, résultat. « Testé ici » veut dire
dans l'environnement de développement (tests automatiques), pas sur un appareil réel.

## Serveur (Supabase)

| Fichier | Problème | Solution | Test | Résultat |
|---|---|---|---|---|
| `supabase/migrations/20261201000000_securite_v2.sql` | Pas de suivi des événements Stripe, des essais, des achats boutique ni du portail. Codes non atomiques. | Tables `stripe_events`, `admin_attempts`, `admin_audit`, `device_creations`, `trial_history`, `store_purchases` ; colonne `paid_through` ; fonction `redeem_code`. Rejouable, aucune suppression. | `supabase/tests/sql_test.ts` (PGlite, vrai PostgreSQL) | 4/4 réussis |
| `supabase/functions/_shared/security.ts` (nouveau) | Aucune signature, aucune session. | Clés dérivées (HKDF) de la clé service_role, licence Ed25519, sessions HMAC, TOTP, empreinte IP. | `supabase/tests/security_test.ts` | 5/5 réussis |
| `supabase/functions/_shared/stores.ts` (nouveau) | Achats boutique non vérifiés. | JWS Apple vérifié jusqu'à la racine (empreinte figée), Google Play Developer API. | `supabase/tests/stores_test.ts` (fausse chaîne de certificats) | 7/7 réussis |
| `supabase/functions/_shared/entitlements.ts` (nouveau) | Un achat pouvait débloquer plusieurs appareils. | Un achat = un appareil ; transfert 3 fois par 30 jours. | Vérification des types (`deno check`) | OK ; pas de test de bout en bout |
| `supabase/functions/_shared/common.ts` | `past_due` sans limite ; abonnement pouvant écraser un accès à vie ou boutique ; erreurs ignorées. | Grâce 3 jours, gardes, `must()`, `grantBlocker`. | `deno check` | OK |
| `supabase/functions/license/index.ts` | Essais illimités, codes non atomiques, pas de signature. | Anti-abus, `redeem_code`, licence signée, action `store`, `?pubkey`. | `deno check` + tests des modules | OK |
| `supabase/functions/stripe-webhook/index.ts` | Accès à vie sans paiement encaissé, doublons, remboursements ignorés. | Voir SECURITY_V2.md. | `deno check` | OK ; à tester avec `stripe trigger` une fois Stripe configuré |
| `supabase/functions/store-notifications/index.ts` (nouveau) | Aucune notification Apple / Google. | App Store Server Notifications V2 et Google RTDN. | `deno check` + tests JWS | OK ; à tester avec l'outil de test d'App Store Connect |
| `supabase/functions/admin/index.ts` | Portail sans blocage ni journal. | Sessions, blocage, TOTP, journal, statistiques, historique. | `deno check` | OK |
| `supabase/bundle/build.py` (nouveau) et `supabase/bundle/*.ts` | Fichiers du tableau de bord faits à la main. | Génération automatique ; la CI vérifie qu'ils sont à jour. | CI « Serveur » | Réussi sur GitHub |

## Portail

| Fichier | Problème | Solution | Test | Résultat |
|---|---|---|---|---|
| `docs/admin/index.html` | Mot de passe à chaque requête, peu de chiffres. | Session, code à 6 chiffres, 12 indicateurs, paiements, historique, journal, filtres, retrait Stripe. | Mode démo ouvert avec Playwright, aucune erreur JavaScript | OK |

## App (Flutter)

| Fichier | Problème | Solution | Test | Résultat |
|---|---|---|---|---|
| `lib/services/license_token.dart` (nouveau) | Cache de licence modifiable, horloge crue. | Vérification Ed25519, horloge protégée. | `test/license_token_test.dart` avec un jeton signé par le vrai code serveur | 5/5 réussis |
| `lib/services/license.dart` | Idem, achats boutique crus localement. | Licence signée obligatoire (si clé publique), 7 jours hors ligne, essai local plafonné, envoi des preuves d'achat au serveur. | `flutter analyze`, suite complète | OK |
| `lib/services/store_billing.dart` | Preuves d'achat jetées. | `StoreReceipt` (JWS Apple / jeton Google). | `flutter analyze` | OK |
| `lib/ui/subscription_screen.dart` | Nombre d'appareils pas dit. | « Chaque forfait couvre 1 appareil », messages hors ligne et transferts. | `flutter analyze` | OK |
| `lib/player/diagnostics.dart` (nouveau) | Aucun diagnostic, identifiants possibles dans les journaux. | Diagnostic, masquage, classement des erreurs. | `test/diagnostics_test.dart` | 11/11 réussis |
| `lib/player/player_engine.dart` | Idem. | `diagnose()`, `mpvStats()`, une seule connexion. | `flutter analyze` | OK |
| `lib/ui/widgets/diagnostic_sheet.dart`, `lib/ui/player_screen.dart` | Messages génériques. | Bouton Diagnostic, message selon la cause. | `flutter analyze` | OK ; pas vu sur appareil |
| `lib/ui/search_screen.dart` (nouveau), `lib/ui/launcher_view.dart` | Pas de recherche globale. | Recherche partout, sans accents, émissions 24 h. | `test/ux_test.dart` | 3/3 réussis |
| `lib/state/app_state.dart`, `lib/ui/home_screen.dart` | Pas de pays favoris ni d'épinglage. | Pays détectés, étoiles, bouton Organiser, émission suivante sous l'aperçu mobile. | `test/ux_test.dart` | Réussi |
| `lib/services/recorder.dart`, `lib/state/settings.dart`, `lib/ui/settings_screen.dart`, `lib/ui/programme_sheet.dart` | Pas de garde disque, pas de nettoyage, pas d'avertissement de chevauchement. | 500 Mo minimum, effacement après N jours, avertissement de connexions. | `test/recorder_test.dart` | 3/3 réussis |
| `lib/services/proxy.dart`, `lib/state/app_state.dart` | Erreurs pouvant afficher des identifiants. | `redact()`. | `flutter analyze` | OK |
| `lib/l10n/strings.dart` | Textes nouveaux. | FR, EN, ES, PT. | Suite complète | OK |

## Télé (Samsung, LG)

| Fichier | Problème | Solution | Test | Résultat |
|---|---|---|---|---|
| `tv/js/license.js` | Accès par défaut sans serveur, cache modifiable. | Licence signée (tweetnacl), essai local plafonné, 7 jours hors ligne, horloge protégée. | `tv/test/license.test.js` | 7/7 réussis |
| `tv/lib/nacl.min.js` (nouveau) | Pas d'Ed25519 sur les vieux navigateurs de télé. | tweetnacl 1.0.3 (domaine public). | Idem | OK |
| `tv/js/app.js`, `tv/js/i18n.js`, `tv/js/config.js` | Messages. | Hors ligne, 1 appareil, clé publique. | Idem | OK |

## CI et documents

| Fichier | Changement |
|---|---|
| `.github/workflows/build.yml` | Job « Serveur » (deno check, tests Deno, test télé) avant les compilations. Aucune publication en boutique. |
| `CONFIDENTIALITE.md`, `docs/confidentialite.html` | Données réelles, durées, ce qui reste après suppression. |
| `AUDIT_V2.md`, `SECURITY_V2.md`, `TEST_REPORT_V2.md`, `PLATFORM_COMPATIBILITY.md`, `DEPLOYMENT_V2.md`, `DOCUMENTATION_ADMIN.md`, `RENTABILITE_V2.md` | Nouveaux. |

Prix inchangés : 2,99, 7,99, 12,99, 19,99 et 39,99 $ CA.
