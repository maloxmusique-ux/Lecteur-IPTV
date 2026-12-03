# Audit final Canalix V3.2

Date : 3 décembre 2026. Point de départ : V3.1 (code `7a6fae1`, documents `2d60d9e`).
Méthode : relecture du code V3.1 dans l'ordre de priorité demandé, correction, puis tests
automatiques sur le commit final (voir TEST_REPORT_V3_2.md). Rien n'a été déployé, publié ou payé.

## Problèmes trouvés et corrections

| # | Priorité | Problème (V3.1) | Gravité | Correction V3.2 | Preuve |
|---|---|---|---|---|---|
| A1 | 1 | `allowed()` (licences) renvoyait `true` sur erreur SQL : limite contournée si la base refusait l'appel. | Critique | Module `_shared/ratelimit.ts` : seule la réponse `true` autorise. Erreur SQL, exception réseau ou réponse inattendue = `503 rate_limit_unavailable`. | `supabase/tests/v3_2_test.ts` (9 tests, dont un vrai client Supabase sans base), `tests/pg/v3_2_test.ts` (droit retiré, base arrêtée) |
| A2 | 1 | Portail : la limite générale laissait passer sur erreur (`!error && ok !== true`). | Critique | Même module, 503 explicite. | mêmes tests + contrôle du code source |
| A3 | 6 | Portail : erreur de lecture de `revoked_before` ignorée, donc « Se déconnecter partout » contournable si la lecture échouait. | Élevée | Lecture obligatoire (`must`), erreur = refus. | relecture |
| A4 | 2 | Coffre : sans trousseau, nouvelle clé écrite en clair dans `vault.key` sans avertissement. | Élevée | Aucune clé n'est plus jamais créée dans un fichier. Sans stockage sécurisé : rien n'est enregistré, identifiants en mémoire, avertissement visible. | `test/vault_test.dart` (16 tests) |
| A5 | 2 | Coffre : `encrypt` renvoyait le texte en clair si la clé manquait. | Élevée | `VaultUnavailable` levée : jamais d'écriture en clair. | idem |
| A6 | 2 | Sources illisibles (clé perdue) : liste vidée puis écrasée au prochain enregistrement. | Élevée | Données copiées sous `sources_unreadable` AVANT toute écriture, jamais effacées sans action de l'utilisateur ; bouton « Réessayer » et « Supprimer les listes illisibles ». | idem |
| A7 | 2 | Migration de l'ancienne clé : pas de vérification avant usage. | Moyenne | Clé du fichier copiée dans le trousseau, relue et comparée, fichier effacé seulement ensuite. Texte en clair ancien : chiffré, relu, puis remplacé. | idem |
| A8 | 2 | Sauvegarde : restauration chiffrait sans vérifier, et effaçait avant d'écrire. | Moyenne | Chiffrement vérifié avant tout effacement ; sans stockage sécurisé, identifiants non écrits et anciens gardés ; message clair. | idem |
| A9 | 3 | Activation manuelle (`grantAccess`) non atomique (K13). | Moyenne | Fonction SQL `admin_grant` : verrous appareil puis licence, cumul des durées, refus d'un accès payant actif (même non renouvelable) ou à vie, journal dans la même transaction. | 6 tests PostgreSQL réels (10 activations simultanées = 10 mois) |
| A10 | 3 | Transfert de licence en plusieurs requêtes (risque de perte ou de doublon en cas d'accès simultané). | Moyenne | Fonction SQL `admin_transfer` (verrous dans un ordre fixe). | 3 tests PostgreSQL réels (10 transferts simultanés = 1 seul) |
| A11 | 3 | Code cadeau pouvait remplacer un abonnement Stripe annulé mais encore actif. | Moyenne | Même règle que le portail : refus `already_subscribed`. | test PostgreSQL réel |
| A12 | 3 | Webhook Stripe après transfert : retrouvait la licence par les métadonnées Stripe (ancien appareil si la mise à jour Stripe échouait). | Moyenne | La licence qui porte l'identifiant d'abonnement fait foi. | relecture, `deno check` |
| A13 | 4 | Télés : secret en stockage non chiffré, aucune détection de copie. | Moyenne | `note_device_network` : plus de 4 réseaux différents en 24 h pour une télé = suspension (licence signée « expirée »), levée par le portail. | 2 tests PostgreSQL réels, tests télé et app |
| A14 | 4 | Une compilation « release » avec `CANALIX_TEST_MODE=true` accordait l'accès sans serveur. | Élevée | Mode test impossible en release (`&& !kReleaseMode`). | `flutter analyze`, relecture |
| A15 | 4 | Comparaison du secret de l'appareil non constante en temps. | Faible | Comparaison à durée constante. | relecture |
| A16 | 5 | Enregistreur maison : blocage global (un appareil bloquait tous les autres, K8). | Faible | `PairingGuard` : blocage par adresse (10 essais, 10 min) et plafond global qui ne touche que les adresses jamais jumelées ; réponse 429 et messages distincts (code faux, trop d'essais, introuvable). | 4 tests |
| A17 | 6 | Portail : double clic = double envoi possible. | Faible | Bouton désactivé pendant l'action. | Playwright (double clic = 1 envoi) |
| A18 | 7 | Diagnostic des saccades : images perdues du décodeur et de l'affichage confondues ; cadence et désentrelacement non vérifiés. | Moyenne | Distinction décodeur / affichage / images en retard, 50 i/s sur écran 60 Hz, entrelacé sans désentrelacement actif. | 4 tests |
| A19 | 8 | Textes : « Mémoire tampon » (réglage inexistant, s'appelle « Mode de lecture ») ; portugais « Ajustes » au lieu de « Configurações ». | Faible | Corrigé dans les 4 langues. | test des traductions |

## Vérifié sans changement nécessaire

- Signature Ed25519 obligatoire (serveur sans clé = 503 ; app et télé sans clé publique = aucun accès ; réponse non signée refusée). Tests existants rejoués.
- Rejeu d'une ancienne licence, horloge reculée, 7 jours hors ligne : tests existants rejoués.
- Restauration d'achat boutique (3 transferts par 30 jours) : inchangée.
- Session du portail : expiration, révocation globale, TOTP à usage unique : tests V3 rejoués.
- Aucune adresse de flux ni identifiant IPTV dans les rapports de diagnostic (test ajouté).

## Non corrigé (voir KNOWN_ISSUES_V3_2.md)

Clé publique absente (bloquant, action du propriétaire), rien de déployé, paiements non configurés,
aucun essai sur appareil réel, télé en français et anglais seulement, revenus des boutiques absents
du portail, pas de HTTPS pour l'enregistreur maison.

## Verdict

**Canalix V3.2 n'est pas prête à la vente.** Le code ne contient plus de contournement connu de la
limite de requêtes, du coffre ou de la signature, mais : la clé de production n'existe pas, le serveur
en ligne est l'ancienne version, aucun paiement réel n'est configuré et rien n'a été essayé sur un
appareil réel. Voir RELEASE_CHECKLIST_V3_2.md.
