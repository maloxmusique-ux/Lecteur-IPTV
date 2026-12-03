# Rapport de tests V3

Date : 3 décembre 2026. Environnement : Linux (conteneur de développement) et GitHub Actions.
**Aucun test sur appareil réel pour la V3.** Un test automatique réussi prouve la logique testée,
pas le fonctionnement sur un appareil.

## Résultats

| Suite | Commande | Résultat |
|---|---|---|
| Analyse Flutter | `flutter analyze` | Aucun problème |
| Tests Flutter | `flutter test` | 64 réussis, 0 échec |
| Types du serveur | `deno check supabase/functions/*/index.ts supabase/bundle/*.ts` | OK |
| Tests serveur | `deno test -A supabase/tests/` | 24 réussis, 0 échec |
| Licence télé | `node tv/test/license.test.js` | 18 réussis, 0 échec |
| Contrôle de production | `python3 tool/check_release_config.py` | Refuse (aucune clé) : comportement attendu |
| Génération de clés | `tool/generate_license_keys.sh` dans un dossier temporaire | Clé publique identique à celle du serveur pour la même clé privée ; fichier privé en droits 600 ; refus d'écraser |
| Portail | Playwright, mode démo, 375 et 1280 px | Aucune erreur JavaScript, pas de débordement |
| CI (commit `040ad79`) | GitHub Actions | « Analyse et tests », « Serveur », « Compilation de contrôle » réussis ; Android, Windows, Télés, Mac/iPhone **refusés au contrôle de sécurité** (attendu tant que la clé manque) |

## Nouveaux tests de sécurité (négatifs)

App (`test/license_service_test.dart`) : clé absente (aucun accès, aucun appel), réponse non
signée, autre clé, autre appareil, licence expirée, révocation, rejeu d'une licence plus ancienne,
cache modifié, grâce non signée, grâce signée, licence de 8 jours (malgré une date locale
falsifiée), licence de 6 jours, horloge reculée, rotation (2 clés), essai local plafonné.

Télé (`tv/test/license.test.js`) : les mêmes, plus tweetnacl absent, adresse vide sans mode test
implicite, jeton signé par le vrai code serveur.

Serveur (`supabase/tests/v3_test.ts`) : IP falsifiée ignorée, empreinte stable, `k` signé,
clé privée dédiée (et clé invalide refusée), TOTP (pas de temps), session révoquée, grâce
fixe malgré les relances, prix identiques entre l'app et le serveur.

Lecteur (`test/diagnostics_test.dart`) : politique de reconnexion (DRM, 403/404, direct, film).

Traductions (`test/translations_test.dart`) : 4 langues, paramètres, clés utilisées, télé.

## Impossibles ici, et pourquoi

| Test | Raison | Où le faire |
|---|---|---|
| Lecture réelle, codecs, matériel, synchronisation | Aucun appareil ni flux IPTV dans le conteneur | RELEASE_CHECKLIST_V3, « Appareils » |
| Stripe (paiement, refus, remboursement, contestation, renvoi d'événement) | Pas de compte ni de secret Stripe | Mode test Stripe + `stripe trigger` |
| Apple et Google réels | Comptes et produits non configurés | Sandbox Apple, testeurs de licence Google |
| Fonctions sur le vrai Supabase | Déploiement interdit pour cette V3 | Après DEPLOYMENT_V3 |
| Compilations iOS, macOS, Windows, Android de production | Bloquées volontairement sans clé publique | Après l'étape 1 de DEPLOYMENT_V3 |
| Samsung, LG | Pas de télé ni d'émulateur | Mode développeur des télés |
| Concurrence réelle de `redeem_code` | PGlite n'a qu'une connexion | Base Supabase de test |
