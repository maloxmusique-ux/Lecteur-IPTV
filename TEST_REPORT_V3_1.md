# Rapport de tests V3.1

**Code testé : commit `7a6fae15a1b360d495ee50d73c99fe36d0e8da19`** (aucun fichier suivi modifié
sans commit au moment des tests). Le commit suivant n'ajoute que des documents (`*.md` et
`test-results/RESULTATS.md`) ; on le vérifie avec :
`git diff --stat 7a6fae1 HEAD` (aucun fichier de code).

Aucun résultat n'est repris d'une version précédente. **Aucun test sur appareil réel.**

## 1. Exécution locale (`bash tool/verify.sh`), copie exacte du rapport produit
| Element | Valeur |
|---|---|
| Date (UTC) | 2026-12-03T20:48:02Z |
| Commit Git teste | `7a6fae15a1b360d495ee50d73c99fe36d0e8da19` |
| Fichiers suivis modifies non commites | 0 |
| Flutter | Flutter 3.47.9 • channel stable • https://github.com/flutter/flutter.git |
| Deno | deno 2.9.6 (stable, release, x86_64-unknown-linux-gnu) |
| Node | v22.23.5 |
| PostgreSQL | postgres (PostgreSQL) 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) |
| Configuration de production | REFUSE (cle absente ou invalide) |
| Compilation CI | locale (pas de CI) |

| Suite | Resultat | Duree | Resume |
|---|---|---|---|
| flutter analyze | REUSSI | 3 s | No issues found! (ran in 1.9s) |
| flutter test | REUSSI | 31 s | 00:25 +75: All tests passed! |
| deno check | REUSSI | 0 s |  |
| deno test | REUSSI | 5 s | ok / 38 passed / 0 failed / 8 ignored (4s) |
| PostgreSQL reel (concurrence) | REUSSI | 3 s | ok / 8 passed / 0 failed (952ms) |
| licence tele | REUSSI | 2 s | licence tele : 18 tests reussis |
| navigation tele (jsdom) | REUSSI | 2 s | navigation tele : 9 tests reussis (simulation jsdom, pas une vraie tele) |
| portail (Playwright) | REUSSI | 3 s |  |

Détail : les 8 tests « ignored » de `deno test` sont les tests PostgreSQL ; ils s'exécutent dans la
ligne « PostgreSQL réel » (ils demandent une base, fournie par `tool/test_db.sh`).

## 2. GitHub Actions sur le même commit
Exécution n° 47199815464 (commit `7a6fae1`) :

| Job | Résultat |
|---|---|
| Analyse et tests (flutter analyze, flutter test) | Réussi |
| Serveur : types, contrôle négatif de la configuration, tests Deno, licence télé, navigation télé (jsdom), PostgreSQL réel | Réussi |
| Compilation de contrôle (APK de test, non publiée) | Réussi |
| Android, Windows, Télés | **Refusés au contrôle de sécurité** : clé publique absente (attendu) |
| Mac et iPhone | En file d'attente au moment du rapport ; refusera au même contrôle |

## 3. Tests ajoutés en V3.1 (négatifs compris)
- Identité (8) : création sécurisée, migration depuis le fichier et les préférences, relance,
  tentative de clonage (copie des préférences sans le trousseau), trousseau en panne (rien en clair),
  panne avec ancienne identité, trousseau qui perd les écritures.
- Clé de licence (4) : clé utilisée, absente, invalide (clé jamais dans l'erreur), clé publique différente.
- Paiements (11) : désordre (ancien abonnement après changement de forfait, pendant le changement),
  doublons, annulation, fin, retard de paiement (grâce fixe), à vie et boutiques protégés, accès offert remplacé.
- PostgreSQL réel (8) : 50 demandes simultanées pour 10 places, 20 doublons simultanés, 2 codes
  simultanés, panne au milieu (code intact), refus payant / à vie, 200 requêtes pour une limite de 50,
  10 livraisons Stripe simultanées, vues et droits.
- Enregistreur maison : réseau local, jetons (autre fichier, code changé, expiré, modifié), ancienne
  adresse avec code refusée.
- Télé (9, jsdom) : touches fléches, OK, Retour vers Rechercher ; saisie, bas, OK lance la chaîne ;
  pays favoris ajout et retrait ; diagnostic sans identifiants ; politique de reconnexion ; classement
  des erreurs ; masquage.
- Lecteur : cause probable (réseau, fournisseur, débit, appareil, DRM, codec).
- Portail (Playwright) : mode démo, transfert, sans erreur JavaScript.

## 4. Impossibles ici
| Test | Raison |
|---|---|
| Lecture réelle, matchs, sous-titres, pistes audio, synchronisation | Aucun appareil ni flux IPTV |
| Trousseau iOS/Mac, Keystore Android, DPAPI réels | Simulés par un faux stockage ; à vérifier sur appareil |
| ANDROID_ID, MachineGuid, UUID du Mac | Code natif non exécutable ici (compilation Android vérifiée par la CI) |
| Stripe, Apple, Google réels | Comptes non configurés |
| Fonctions sur le vrai Supabase, en-têtes IP | Déploiement interdit |
| Télés Samsung et LG | Pas de télé ni d'émulateur ; navigation simulée dans jsdom |
| Compilations de production | Refusées sans clé publique (voulu) |
