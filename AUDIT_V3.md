# Audit indépendant Canalix V3

Date : 3 décembre 2026. Base : archive V2 (commit `6778783`). Chaque constat a été vérifié
dans le code, pas dans les documents. Aucun test sur appareil réel n'a été fait pour cet audit.

Gravité : critique, élevée, moyenne, faible. La colonne « État » est mise à jour après les
corrections (voir CHANGELOG_V3.md).

## 1. Écarts entre les documents V2 et le code

| Document V2 | Affirmation | Réalité dans le code |
|---|---|---|
| SECURITY_V2.md, AUDIT_V2.md | « Licence signée : modifier le cache ne débloque plus rien » | Faux tant que `licensePubKey` est vide (valeur livrée) : `_signed` est faux, l'app relit `license_cache` non signé et croit toute réponse du serveur. Même chose sur la télé. |
| SECURITY_V2.md | « 7 jours hors ligne au plus » | La date de dernière vérification (`license_verified`) est une valeur locale non signée : la modifier prolonge le hors ligne. |
| SECURITY_V2.md | « Le cache ne sert qu'aux détails » | Le champ `autoRenew` (non signé, pris dans le cache) donne 3 jours de grâce supplémentaires. |
| SECURITY_V2.md | « Aucun achat n'est cru sur parole » | Si le serveur répond `store_not_configured`, l'app accepte l'achat Google déclaré localement, sans limite de temps. |
| SECURITY_V2.md | « Blocage après 10 échecs par adresse » | L'adresse est prise dans le 1er élément de `x-forwarded-for`, que le client peut fixer lui-même : la limite par adresse se contourne (la limite globale de 50 tient). |
| SECURITY_V2.md | « Chaque événement Stripe n'agit qu'une fois » | Vrai en séquence, faux pour deux livraisons simultanées : l'événement n'est inscrit qu'après le traitement. |
| DEPLOYMENT_V2.md | « La CI ne publie rien en boutique » | Vrai. Mais elle compile des versions « de production » sans clé publique. |
| RENTABILITE_V2.md | Prix 2,99 / 7,99 / 12,99 / 19,99 / 39,99 | Vrai dans l'app (`Plan`). Le serveur ne vérifie pas que les prix Stripe configurés (`STRIPE_PRICE_*`) correspondent à ces montants. |

## 2. Constats

| # | Fichier, fonction | Problème | Gravité | Conséquence | Correction | Test de preuve | État |
|---|---|---|---|---|---|---|---|
| L1 | `lib/config/brand.dart` `licensePubKey`, `lib/services/license.dart` `_signed`, `_fromServer`, `init` | Clé publique vide par défaut : licences non signées acceptées, cache non signé cru. | Critique | Accès payant obtenu en modifiant le cache ou en imitant le serveur. | Clés publiques obligatoires hors mode test ; sans clé, l'app bloque l'accès (« version mal configurée ») ; mode test seulement par `CANALIX_TEST_MODE=true`. | `test/license_service_test.dart` : clé absente, réponse non signée, cache modifié. | Corrigé |
| L2 | `tv/js/license.js` `signed`, `tv/js/config.js` | Même faille sur Samsung et LG ; mode test déduit d'une adresse vide. | Critique | Idem sur télé. | `licensePubKeys` obligatoire, `testMode` explicite, fermeture par défaut. | `tv/test/license.test.js` | Corrigé |
| L3 | `.github/workflows/build.yml`, `tv/build.sh` | Compilation de production possible sans clé publique. | Élevée | Version vendue sans vérification. | `tool/check_release_config.py` exécuté avant chaque compilation ; échec si clé absente ou différente entre app et télé. | Lancement du script avec et sans clé. | Corrigé |
| L4 | `license.dart` `_recompute`, `tv/js/license.js` `offline` | Limite hors ligne calculée sur une date locale non signée. | Élevée | Hors ligne illimité en modifiant une préférence. | Calcul sur `iat` (heure signée par le serveur) + horloge protégée. | Tests « vieille licence en cache ». | Corrigé |
| L5 | `license.dart` `_fromToken` | `autoRenew` non signé donne une grâce de 3 jours. | Moyenne | 3 jours gratuits. | Champ `r` signé par le serveur. | Test « cache modifié ». | Corrigé |
| L6 | `license.dart` `_storeMerge` | Achat local cru si le serveur ne peut pas vérifier Google. | Élevée | Achat factice accepté sur un appareil modifié. | Supprimé : sans vérification serveur, pas d'accès ; message clair. Prérequis de publication : `GOOGLE_SERVICE_ACCOUNT`. | Revue du code + test. | Corrigé |
| L7 | `security.ts` `signLicense`, clients | Aucune rotation de clé possible. | Moyenne | Changer de clé bloquerait tous les clients. | Identifiant de clé `k` dans la licence, liste de clés acceptées par les clients, clé privée dédiée `LICENSE_ED25519_PRIVATE_KEY`. | Tests : 2 clés acceptées, autre clé refusée. | Corrigé |
| L8 | `security.ts` `masterKey` | Clé de licence dérivée de la clé service_role. | Moyenne | Rotation de la clé Supabase = toutes les licences invalides. | Clé privée Ed25519 dédiée (secret), générée sur le Mac par `tool/generate_license_keys.sh`, la dérivation reste en secours. | Test Deno avec clé fournie. | Corrigé |
| S1 | `security.ts` `ipHash` | `x-forwarded-for` falsifiable. | Élevée | Force brute du portail et essais gratuits illimités par adresse. | Priorité à `cf-connecting-ip`, `x-real-ip`, puis dernier élément de `x-forwarded-for`. | Test Deno avec en-tête falsifié. | Corrigé |
| S2 | `stripe-webhook/index.ts` | Idempotence non atomique. | Moyenne | Double traitement possible (le doublon « à vie » serait remboursé deux fois, Stripe refuse le 2e). | Inscription de l'événement avant traitement, retirée en cas d'erreur. | Revue + `deno check` (pas de Stripe réel ici). | Corrigé |
| S3 | `common.ts` `saveSubscription` | `past_due` sans `paid_through` : grâce recalculée à chaque relance Stripe. | Élevée | Accès gratuit pendant toutes les relances (jusqu'à 3 semaines). | Grâce comptée depuis le début de la période impayée. | Test Deno de `graceEnd`. | Corrigé |
| S4 | `license/index.ts` `checkout` | Montant des prix Stripe jamais vérifié. | Moyenne | Mauvais prix facturé si une variable est mal configurée. | Vérification du montant et de la devise CAD avant de créer la session. | Test Deno de `PLAN_CENTS`. | Corrigé |
| S5 | `admin/index.ts` connexion | Code TOTP réutilisable pendant 90 s. | Faible | Rejeu d'un code intercepté. | Pas de TOTP déjà utilisé (table `admin_totp_used`). | Test Deno. | Corrigé |
| S6 | `admin/index.ts` | Déconnexion seulement côté navigateur ; session non révocable avant 12 h. | Faible | Session volée valable 12 h. | Action `logout` qui révoque toutes les sessions (date de révocation). | Test Deno. | Corrigé |
| S7 | `admin/index.ts` `stats` | Charge toutes les tables en mémoire. | Moyenne | Lent au delà de quelques dizaines de milliers d'appareils. | À remplacer par une vue SQL agrégée. | Aucun | Ouvert (KNOWN_ISSUES_V3) |
| S8 | `license/index.ts` | Aucune limite générale de requêtes (hors création). | Faible | Coût en cas d'abus. | Limite côté Supabase (plan) ou table de compteurs. | Aucun | Ouvert |
| S9 | `license/index.ts` `redeem` | Code consommé avant `grantAccess` ; si celui-ci échoue, le code est perdu. | Faible | Rare. | Ordre des vérifications déjà fait par `grantBlocker`. | Aucun | Ouvert |
| S10 | `stores.ts` | Achats Apple « Sandbox » acceptés en production. | Faible | Testeurs TestFlight gratuits. Nécessaire pour la vérification d'Apple. | Documenté ; variable `APPLE_ACCEPT_SANDBOX`. | Test Deno. | Corrigé (réglable) |
| C1 | `lib/services/license.dart` `_loadIdentity` | Secret de l'appareil en clair (préférences et fichier). | Moyenne | Copier ces fichiers clone l'appareil et sa licence. | Trousseau iOS / Keystore Android (`flutter_secure_storage`). | Sur appareil. | Ouvert |
| C2 | `lib/services/store_billing.dart` | `completePurchase` avant la vérification serveur. | Faible | Google confirme l'achat même si le serveur échoue ; l'achat reste vérifiable plus tard (restauration). | Comportement voulu (sinon remboursement automatique Google à 3 jours). | Aucun | Accepté |
| P1 | `lib/player/player_engine.dart` `diagnose` | En erreur, le lecteur est arrêté puis relancé : correct. Pendant une lecture saine, aucune 2e connexion : correct. | Aucun | Aucun | Aucun | `test/diagnostics_test.dart` | Conforme |
| P3 | `lib/player/player_engine.dart` `_scheduleRetry` | Direct : tentatives sans fin toutes les 15 s, même pour un flux DRM ou un accès refusé (403). | Moyenne | Charge inutile, risque que le fournisseur bloque le compte, aucun moyen pour l'utilisateur de comprendre. | `retryDelay` : DRM jamais, 403/404 cinq fois, puis message clair et bouton « Réessayer ». | `test/diagnostics_test.dart` | Corrigé |
| P2 | `lib/services/home_recorder.dart` | Enregistreur maison en HTTP sur le réseau local, code dans l'adresse des fichiers (`?k=`). | Moyenne | Le code peut se lire sur le réseau local. Blocage 10 essais présent. | HTTPS impossible sans certificat ; documenté. | Aucun | Ouvert |
| R1 | `lib/services/recorder.dart` | Vérifié : garde d'espace (500 Mo), nettoyage réglable, avertissement de chevauchement, reprise après coupure. | Aucun | Aucun | Aucun | `test/recorder_test.dart` | Conforme |
| T1 | `lib/l10n/strings.dart` | Vérifié : toutes les clés utilisées existent, 4 langues, mêmes paramètres. Aucun test n'empêchait une régression. | Faible | Texte manquant possible plus tard. | Test automatique des traductions. | `test/translations_test.dart` | Corrigé |
| U1 | télé (`tv/`) | Pas de recherche globale, pas de pays favoris, pas de diagnostic. | Moyenne | Fonctions absentes sur télé. | À faire. | Aucun | Ouvert |
| CI1 | `.github/workflows/build.yml` | La pré-version « Dernière version » est mise à jour à chaque poussée sur `main`. | Faible | Fichiers de test publics. | Gardé (pré-version, pas de boutique) ; bloqué sans clé publique par L3. | Aucun | Conforme |

## 3. Ce qui a été vérifié et jugé conforme

- RLS active sur toutes les tables ; `anon` et `authenticated` sans droits (test SQL).
- Aucune concaténation SQL : requêtes par le client Supabase et fonction `redeem_code` à paramètres.
- Entrées validées : identifiant (regex), secret (16 à 200 caractères), plateforme (40), code (40).
- Vérification Apple : chaîne x5c, racine figée, extensions, dates, ES256, app, produit (tests).
- Google : état relu à la source à chaque notification.
- Portail : toutes les opérations sont des actions serveur protégées par session ; modifier le
  JavaScript ne donne aucun droit.
- Diagnostic : identifiants masqués, DRM signalée et jamais contournée.
- Traductions : complètes en 4 langues pour l'app ; français et anglais pour la télé.
- Migrations : rejouables, sans suppression (test PGlite en double application).

## 4. Non vérifiable dans cet environnement

- Lecture réelle (codecs, matériel, synchronisation) : nécessite des appareils et des flux IPTV.
- Stripe, Apple, Google réels : comptes et secrets non configurés.
- Compilation iOS/macOS : seulement sur le Mac ou dans la CI macOS.
- Samsung et LG : pas de télé ni d'émulateur ici.
