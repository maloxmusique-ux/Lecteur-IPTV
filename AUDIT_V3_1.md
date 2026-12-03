# Audit et plan V3.1

Code de départ : commit `47e90a7` (archive Canalix-V3-code-source.zip). Code corrigé et testé :
commit `7a6fae1` (voir TEST_REPORT_V3_1.md). Constats vérifiés dans le code.

## Écart relevé sur la V3

Le rapport V3 citait le commit `040ad79` pour les résultats de la CI, alors que l'archive
correspondait à `47e90a7` (même code, seuls des documents avaient changé entre les deux). La V3.1
corrige la traçabilité : `tool/verify.sh` écrit le commit exact testé, les versions des outils et
signale tout fichier modifié sans commit.

## Constats et plan (ordre d'exécution)

| # | Fichier, fonction | Problème | Gravité | Correction V3.1 | Preuve | État |
|---|---|---|---|---|---|---|
| 1 | `lib/services/license.dart` `_loadIdentity` | Secret de l'appareil en clair (préférences et `device.json`). | Élevée | `DeviceIdentityStore` : Trousseau (iOS « cet appareil seulement », Mac sans partage de trousseau), Keystore Android, DPAPI Windows, libsecret Linux ; migration de l'ancienne identité (même identifiant) puis effacement du clair ; relecture après écriture ; en cas de panne : identité en mémoire seulement, signalée, jamais écrite en clair. | `test/device_identity_test.dart` (8) | Corrigé |
| 2 | `supabase/functions/license/index.ts` `register` | Réinstaller l'app redonnait un essai (K5). | Moyenne | Indice d'installation haché sur l'appareil (ANDROID_ID, MachineGuid, UUID du Mac ; iPhone : le Trousseau survit à la désinstallation), essai refusé si l'identifiant OU l'indice a déjà servi ; 3 essais par réseau par jour et 6 par 30 jours ; raison affichée ; transfert de licence par le portail. | Code + revue ; serveur non testé de bout en bout | Corrigé (limites documentées) |
| 3 | `supabase/functions/_shared/security.ts` `licenseKey` | Clé de secours dérivée de `SUPABASE_SERVICE_ROLE_KEY`. | Élevée | `LICENSE_ED25519_PRIVATE_KEY` obligatoire, aucun secours ; erreurs `license_key_missing`, `license_key_invalid`, `license_key_mismatch` (avec `LICENSE_ED25519_PUBLIC_KEY`) ; réponse 503 explicite ; clé jamais dans les messages. | `supabase/tests/v3_test.ts` | Corrigé |
| 4 | `license/index.ts` `redeem` | Code consommé avant l'activation (K13). | Moyenne | Fonction SQL `redeem_and_grant` : vérifications, consommation et licence dans une transaction, verrous sur le code et l'appareil. | `supabase/tests/pg/concurrency_test.ts` sur PostgreSQL 16 réel : 50 demandes simultanées pour 10 places, 20 doublons, 2 codes simultanés, panne au milieu, refus payant / à vie | Corrigé |
| 5 | `tv/js/*` | Pas de recherche, pays favoris, diagnostic ; 5 essais puis abandon même en direct ; messages identiques. | Moyenne | `tv/js/diag.js` (mêmes règles que l'app), onglet Rechercher, Pays favoris, Diagnostic (test du serveur seulement si rien ne joue), arrêt intelligent, messages par cause, OK pour réessayer. | `tv/test/nav.test.js` (9, simulation jsdom) | Corrigé (non testé sur télé) |
| 6 | `admin/index.ts` `stats` | Tables entières chargées en mémoire ; aucune pagination ; aucune limite générale. | Moyenne | Vues `admin_stats`, `admin_revenue`, `admin_revenue_platform`, `admin_platforms` ; pagination (`page`, `size`, `total`) ; `hit_rate_limit` atomique par adresse et au total (portail) et par adresse, par appareil et au total (licences). | Tests PostgreSQL (vues, 200 appels simultanés pour 50 permis), portail Playwright | Corrigé |
| 7 | `lib/services/home_recorder.dart` | Code de jumelage dans les adresses de fichiers ; aucune restriction de réseau ; comparaison non constante. | Moyenne | Jetons de fichier signés (6 h, liés au fichier, annulés si le code change) ; réseau local seulement ; code dans l'en-tête seulement ; comparaison constante. HTTPS non réalisable (expliqué). | `test/home_auth_test.dart`, `test/home_recorder_test.dart` | Corrigé |
| 8 | `lib/player/diagnostics.dart` | Le diagnostic listait des constats sans dire où chercher. | Faible | `verdictOf` : réseau, fournisseur, débit, appareil, DRM, codec. | `test/diagnostics_test.dart` | Corrigé |
| 9 | `_shared/common.ts` `saveSubscription` | Un « deleted » de l'ancien abonnement reçu pendant un changement de forfait pouvait écrire une licence expirée et bloquer le nouvel abonnement. | Élevée | `decideSubscription` (fonction pure) : un abonnement terminé ne touche jamais une licence qui n'est pas la sienne. | `supabase/tests/payments_test.ts` (11, dont désordre et doublons) | Corrigé |
| 10 | `docs/admin/index.html` | Émojis dans les titres (contraire au style demandé). | Faible | Retirés. | Revue | Corrigé |
| 11 | `lib/services/vault.dart` | Si le trousseau est indisponible, la clé du coffre des identifiants IPTV va dans un fichier privé, sans avertir l'utilisateur. | Moyenne | Non corrigé en V3.1 (voir KNOWN_ISSUES_V3_1). | | Ouvert |
| 12 | `lib/services/home_recorder.dart` `_authorized` | Blocage global après 10 codes faux : un appareil du réseau local peut bloquer les autres 10 min. | Faible | Non corrigé. | | Ouvert |

## Vérifié, conforme

- Génération Ed25519 (`tool/generate_license_keys.sh`) : la clé publique produite est celle que le
  serveur calcule pour la même clé privée (vérifié en V3 et refait en V3.1 avec la clé de test).
- Identifiants de clés, rotation (2 clés acceptées), expiration, révocation, hors ligne (7 jours sur
  l'heure signée), rejeu, absence de clé, serveur muet : tests app (16), télé (18).
- La compilation de production reste impossible sans clé (`tool/check_release_config.py`, CI).
