# Audit Canalix V2

> Document de la V2, remplacé par la V3 (voir AUDIT_V3.md et les fichiers *_V3.md). Certaines affirmations ci-dessous étaient fausses tant que la clé publique manquait.


Date : 2 décembre 2026. Dépôt : `maloxmusique-ux/Lecteur-IPTV` (commit de départ `5b32e22`).

Méthode : lecture du code (app Flutter, application télé, fonctions Supabase, migrations,
portail, CI), revue de sécurité ciblée sur les licences et les paiements, puis corrections
par étapes avec des tests après chaque étape. Aucun test n'a été fait sur un appareil réel
pendant cette V2 (voir TEST_REPORT_V2.md).

Gravité : C critique, H haute, M moyenne, L faible.

## 1. Sécurité, licences et abonnements (prioritaire)

| # | Constat au départ | Gravité | État V2 |
|---|---|---|---|
| C1 | Télé : sans réponse du serveur, `canPlay()` donnait l'accès (« fail open »). Le cache local `license` suffisait pour débloquer. | C | Corrigé : essai local plafonné depuis le premier lancement, licence signée exigée, 7 jours hors ligne au plus. |
| C2 | Achats App Store / Google Play crus sur parole par l'app, jamais vérifiés par le serveur. Pas de notifications de renouvellement ni de remboursement. | C | Corrigé côté code : vérification JWS Apple jusqu'à la racine Apple Root CA G3, Google Play Developer API, notifications Apple V2 et Google RTDN. À brancher dans App Store Connect et la Play Console. |
| C3 | Stripe : accès à vie donné dès `checkout.session.completed`, même pour un paiement non encaissé. Remboursements et contestations ignorés. | C | Corrigé : `payment_status = paid` exigé, `async_payment_succeeded/failed`, `charge.refunded` et `charge.dispute.created` retirent l'accès. |
| H1 | Codes cadeaux : lecture puis écriture séparées, on pouvait dépasser le nombre d'utilisations avec des demandes simultanées. | H | Corrigé : fonction SQL `redeem_code` en une seule transaction. |
| H2 | Essai gratuit illimité : nouvel identifiant = nouvel essai. | H | Corrigé : empreinte d'identifiant gardée (`trial_history`), 5 essais par adresse IP et par 24 h (empreinte IP gardée 48 h). Limite restante : réinstallation hors ligne (voir SECURITY_V2.md). |
| H3 | Abonnement Stripe en retard de paiement (`past_due`) : accès gardé sans limite. | H | Corrigé : 3 jours de grâce après la fin de la période payée (`paid_through`). |
| H4 | Portail : mot de passe envoyé à chaque requête, aucun blocage, aucun journal. | H | Corrigé : session signée 12 h, blocage après 10 échecs en 15 min (50 au total), code à 6 chiffres optionnel, journal des actions. |
| M1 | Cache de licence non signé dans l'app, horloge de l'appareil crue. | M | Corrigé : licence Ed25519 signée par le serveur, horloge protégée contre le recul. |
| M3 | Webhook Stripe : erreurs de base ignorées, événements en double ou dans le désordre. | M | Corrigé : `stripe_events` (une seule fois), relecture de l'abonnement chez Stripe, erreur 500 pour que Stripe réessaie. |
| M4 | Changement de forfait Stripe : ancien abonnement pas toujours arrêté ; un abonnement pouvait écraser un accès à vie. | M | Corrigé : ancien abonnement arrêté, accès à vie protégé, doublon à vie remboursé. |
| M5 | Télé : vraie adresse MAC Samsung utilisée ; course à la création d'appareil. | M | Corrigé : identifiant aléatoire « local » partout, création vérifiée. Aucun texte ne présente l'identifiant comme une adresse MAC matérielle. |
| L1 | `platform` sans limite de longueur. | L | Corrigé (40 caractères). |
| L2 | Codes générés avec un léger biais (modulo). | L | Corrigé (tirage avec rejet). |
| L3 | Erreurs de base non vérifiées dans plusieurs fonctions. | L | Corrigé (`must()`). |
| L4 | Mode test (`_testCall`, paiement simulé) présent dans le code de production. | L | Gardé : actif seulement si `LICENSE_API` est vide, ce qui n'est jamais le cas dans les compilations de la CI. Aucun faux paiement en production. |

Nombre d'appareils par abonnement : 1. C'est maintenant écrit sur l'écran des forfaits
(app et télé). Un achat App Store / Google Play peut changer d'appareil 3 fois par 30 jours.

## 2. Portail administrateur

Au départ : statistiques limitées (appareils, actifs, revenus Stripe), codes, activation,
retrait des accès offerts seulement. Ajouté en V2 : essais en cours, à vie, expirés,
revenus du mois, de l'année, à vie, remboursements, répartition par système, paiements
récents, historique par appareil, changement de date d'un accès offert, retrait d'un accès
Stripe (abonnement arrêté), « Qui a utilisé ce code ? », journal des actions, filtres.
Aucune clé secrète dans le portail (seule la clé publique Supabase, publique par nature).

## 3. Lecteur

| Constat | État |
|---|---|
| Reconnexion avec délai croissant déjà en place (plafond 15 s), relance si le flux reste bloqué. | Gardé. |
| Message de reconnexion identique pour toutes les causes. | Corrigé : message selon la cause (accès refusé, chaîne introuvable, serveur en panne, réseau, DRM). |
| Aucun moyen de comprendre un match qui saccade. | Ajouté : diagnostic (serveur, type de flux, DRM, images perdues, décalage son/image, débit, cache, désentrelacement, décodage matériel) et rapport copiable sans identifiants. |
| Le test du serveur pouvait ouvrir une 2e connexion chez le fournisseur. | Évité : pas de test direct pendant une lecture saine ; sinon le lecteur est arrêté pendant le test. |
| Journaux pouvant contenir des adresses avec identifiants. | Corrigé : masquage (`redact`). |
| Son iOS : la libmpv iOS n'a pas le filtre `volume`. | Déjà corrigé avant la V2 (égaliseur seul, repli). |
| Match qui saccade (capture « Ça bug ») | Cause non confirmée : il manque les détails (chaîne, appareil). Hypothèse : désentrelacement logiciel du 1080i. Le diagnostic donnera la réponse. |

## 4. Guide, UX, catégories

Déjà présents : émissions à venir sous l'aperçu (ordinateur), barre de progression,
rappels, catégories cachées, ordre et verrouillage (Réglages). Ajouté en V2 : recherche
globale (chaînes, films, séries, émissions des prochaines 24 h, sans accents), pays favoris
(détectés d'après « FR | », « [UK] », etc.), étoile pour épingler une catégorie, bouton
Organiser sur la page des catégories, émission suivante et progression sous l'aperçu mobile.

Pas fait en V2 : navigation par date dans le guide au delà de l'existant, recherche dans
la grille du guide, mêmes fonctions sur la télé (Samsung, LG).

## 5. Enregistrements

Déjà présents : reprise après coupure (reconnexion et ajout au même fichier), fusion des
épisodes à la suite, raisons d'échec lisibles, espace disque affiché. Ajouté : refus de
commencer sous 500 Mo libres (raison claire), avertissement de chevauchement (chaque
enregistrement prend une connexion du fournisseur), effacement automatique réglable.

iPhone et iPad : iOS ne permet pas d'enregistrer app fermée. Mac : l'app doit rester ouverte
(ou l'enregistreur maison). Rien de plus n'est promis.

## 6. Multi-écran, diffusion, contrôle parental

Multi-écran déjà limité au nombre de connexions du compte Xtream. Contrôle parental (code,
catégories verrouillées, profils enfants) déjà présent. Pas de changement en V2.

## 7. Confidentialité

Politique corrigée : hébergement réel (Supabase, États-Unis, us-east-1), Loi 25, LPRPDE,
nouvelles données (preuves d'achat, empreintes IP 48 h, empreinte d'essai, journal du portail
2 ans, tentatives 30 jours), ce qui reste après suppression. Le serveur applique ces durées
(effacements automatiques dans les fonctions).

## 8. CI

Les compilations attendent maintenant les tests de l'app et du serveur. La CI publie une
pré-version de test (« Dernière version »), jamais dans les boutiques.

## Problèmes non résolus

1. Rien n'est encore déployé sur le vrai serveur Supabase (migration V2 et 4 fonctions).
2. La clé publique des licences n'est pas encore inscrite dans l'app et la télé : tant
   qu'elle est vide, l'app accepte les réponses non signées (comportement d'avant).
3. Achats Google : le secret `GOOGLE_SERVICE_ACCOUNT` n'existe pas encore ; en attendant,
   l'app fait confiance à Google Play localement (et le serveur répond « non configuré »).
4. Notifications Apple et Google à brancher (adresses dans DEPLOYMENT_V2.md).
5. Le bogue du match n'est pas identifié (détails manquants).
6. Télé : pas de recherche globale ni de pays favoris.
7. Aucun test sur appareil réel pendant la V2.
8. Réinstallation hors ligne de l'app = nouvel essai local de 7 jours tant que le serveur
   n'est pas joint (limite connue).
