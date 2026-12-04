# Rapport de tests V3.2

Tous les résultats ci-dessous ont été produits le 3 décembre 2026 sur le commit
**`f6b900f913c1571d47ae66f1d44a05deeee63030`** (code et documents V3.2, 0 fichier modifié sans commit),
par `bash tool/verify.sh`. Aucun résultat n'est repris d'une version précédente. Le rapport brut
est `test-results/RESULTATS.md` (ajouté dans le commit suivant, qui ne contient que ce rapport et
ce fichier).

## Outils
| Outil | Version |
|---|---|
| Flutter | 3.47.9 (stable) |
| Deno | 2.9.6 |
| Node | 22.23.5 |
| Playwright (Chromium) | 1.63.0 |
| jsdom | 24.1.3 |
| PostgreSQL | 16.15 (serveur réel temporaire, créé et détruit par `tool/test_db.sh`) |

## Résultats
| Suite | Commande | Heure (UTC) | Résultat | Détail |
|---|---|---|---|---|
| Analyse Dart | `flutter analyze` | 22:10:14 | Réussi | aucun problème |
| Tests Flutter | `flutter test` | 22:10:18 | Réussi | 100 tests (75 en V3.1 + 25 nouveaux) |
| Types serveur | `deno check` sur les 4 fonctions et les 4 paquets ; paquets régénérés identiques au dépôt | 22:10:43 | Réussi | |
| Tests serveur | `deno test -A supabase/tests/` | 22:10:43 | Réussi | 47 réussis ; 21 ignorés ici car ils demandent PostgreSQL (lancés juste après) |
| PostgreSQL réel | `bash tool/test_db.sh` | 22:10:49 | Réussi | 21 tests (8 V3.1 + 13 V3.2) ; migrations appliquées deux fois (rejouables) |
| Licence télé | `node tv/test/license.test.js` | 22:10:52 | Réussi | 20 tests |
| Navigation télé | `node nav.test.js` (jsdom) | 22:10:53 | Réussi | 9 tests, simulation |
| Portail | `node tool/test_portal.js` (Chromium) | 22:10:56 | Réussi | 5 contrôles : transfert, suspendu affiché, levée envoyée une seule fois malgré un double clic, liste à jour, aucune erreur JavaScript |
| Configuration de production | `python3 tool/check_release_config.py` | 22:10:58 | **Refusée (attendu)** | aucune clé publique inscrite |

## Nouveaux tests V3.2
| Fichier | Nb | Ce qui est prouvé |
|---|---|---|
| `supabase/tests/v3_2_test.ts` | 9 | erreur SQL, exception, réponse inattendue, vrai client Supabase sans base : toujours « indisponible » (503), jamais permis ; journal sans clé ni message brut ; plus aucun chemin « permis sur erreur » dans le code |
| `supabase/tests/pg/v3_2_test.ts` | 13 | 10 activations simultanées = 10 mois et 10 lignes de journal ; accès payant (Stripe, Apple, Google, renouvelable ou non) et à vie jamais remplacés, sans journal ; activation + code simultanés cumulés ; code refusé sur abonnement annulé encore actif ; 10 transferts simultanés = 1 ; transferts croisés sans interblocage ; achat boutique non transférable ; télé suspendue au 5e réseau, téléphone jamais, levée ; 100 appels simultanés du même réseau = pas de suspension ; droit retiré et base arrêtée = « indisponible » |
| `test/vault_test.dart` | 16 | clé neuve jamais dans un fichier ; trousseau en panne = aucune clé, `encrypt` refuse ; trousseau qui « accepte » sans garder = indisponible ; migration vérifiée puis fichier effacé ; migration impossible = fichier gardé ; mauvaise clé = `VaultKeyLost` ; ancien texte en clair chiffré et vérifié ; jamais d'écriture en clair ; clé perdue = données mises de côté, jamais écrasées, récupérables ; trousseau verrouillé puis revenu ; choix « ne pas mémoriser » ; sauvegarde vers un autre appareil ; restauration sans trousseau = anciens identifiants gardés |
| `test/home_auth_test.dart` | 4 | blocage par adresse (une autre télé continue) ; plafond global qui épargne les adresses jumelées ; code vide refusé ; nouveau code = plus de confiance |
| `test/diagnostics_test.dart` | 4 | décodeur et affichage distingués ; 50 i/s sur 60 Hz signalé (pas 25/50 ni 59,94/60) ; entrelacé sans désentrelacement ; aucun identifiant dans le rapport |
| `test/license_service_test.dart` | 1 | appareil suspendu : accès coupé par l'état signé ; le champ non signé seul ne change rien |
| `tv/test/license.test.js` | 2 | mêmes règles sur la télé |
| `tool/test_portal.js` | 3 contrôles | suspension affichée, double clic = 1 envoi, liste à jour |

## Intégration continue (GitHub Actions)
Exécution 47214665827 sur `f6b900f` :

| Travail | Résultat |
|---|---|
| Analyse et tests | Réussi |
| Serveur (licences, paiements, base PostgreSQL) | Réussi |
| Compilation de contrôle (APK debug en mode test, non publiée) | Réussi à la 2e tentative. La 1re a échoué au téléchargement des dépendances Gradle : Maven Central a répondu 429 « Too Many Requests » ; aucun lien avec le code. |
| Android, Windows, Mac et iPhone, Télés | Échec **voulu** au contrôle « CONFIGURATION DE PRODUCTION INCOMPLETE » (clé publique absente) |

## Non testé (impossible ici)
- Aucun appareil physique : iPhone, iPad, Android, Android TV, Fire Stick, Mac, Windows, Samsung, LG.
- Aucun vrai trousseau, Keystore ou DPAPI (simulés par un faux stockage dans les tests).
- Aucune lecture vidéo réelle ni match en direct ; libmpv non lancé.
- Aucun paiement réel ou en mode test chez Stripe, Apple ou Google.
- Aucun déploiement : les fonctions n'ont tourné que dans les tests (logique) et sur une base locale.
- Comportement des en-têtes d'adresse IP de l'infrastructure Supabase.

---

# 2e partie : administration intégrée et prix à vie

Résultats produits le 4 décembre 2026 (01:57 UTC) par `bash tool/verify.sh` sur le commit
**`ec472a326cc5ca085b27025e5e74f93e14286538`** (branche `v3.2-admin`, 0 fichier modifié sans
commit). Aucun résultat repris d'une exécution précédente.

| Suite | Résultat | Détail |
|---|---|---|
| `flutter analyze` | Réussi | aucun problème |
| `flutter test` | Réussi | 113 tests (100 + 13 nouveaux d'administration) |
| `deno check` (4 fonctions, 4 paquets régénérés identiques) | Réussi | |
| `deno test -A supabase/tests/` | Réussi | 60 réussis (47 + 13 nouveaux) ; 28 ignorés ici car ils demandent PostgreSQL |
| `bash tool/test_db.sh` (PostgreSQL 16.15 réel) | Réussi | 28 tests (21 + 7 nouveaux), migrations appliquées deux fois |
| Licence télé, navigation télé | Réussi | 20 et 9 tests |
| Configuration de production | Refusée (attendu) | clé publique absente |

Le test Playwright du portail web a été retiré avec le portail.

## Les 20 scénarios demandés

| # | Scénario | Test | Résultat |
|---|---|---|---|
| 1-2 | Utilisateur normal : aucune option admin, aucun appel réseau | `test/admin_test.dart` (« 1-2 », « écran À propos ») | Réussi |
| 3-4 | Accès direct à une action admin : refusé | app : « 3-4 » ; serveur : `admin_auth_test.ts` (aucun jeton, jeton refusé, autre compte) | Réussi |
| 5-6 | Modifier son rôle (rôle dans le jeton ou le profil, courriel admin dans le profil, 2e compte même courriel) : refusé | `admin_auth_test.ts` « role admin ajouté », `pg/admin_test.ts` « autorisation par UUID » ; écriture dans `admin_identity` refusée à `service_role`, `authenticated`, `anon` | Réussi |
| 7-10 | Admin : écran secret, Supabase Auth, TOTP, UUID reconnu, panneau ouvert | « 7-10 », « geste discret », `pg` « autorisation » | Réussi (Supabase Auth simulé) |
| 11-13 | Retour à la télé et retour à l'administration sans reconnexion | « 11-13 », « tableau de bord : 7 onglets… Télé » | Réussi |
| 12 | Regarder les chaînes en tant qu'admin | La session admin est indépendante de la licence et du lecteur (code), aucune lecture vidéo réelle | Non testé en vrai |
| 14-15 | Autre adresse avec TOTP valide : refusée | « 14-15 », `pg` « not_admin » | Réussi |
| 16-17 | 2e initialisation : refusée (même compte, autre compte, 10 simultanées) | « 16-17 », `pg` « initialisation unique », « 10 initialisations simultanées » | Réussi |
| 18-20 | Déconnexion : sessions fermées, plus d'accès, copie de session refusée | « 18-20 », `pg` « Se déconnecter partout », session supprimée = `session_revoked` | Réussi |

Autres tests :
- initialisation refusée sans courriel vérifié, sans TOTP, avec une session `aal1` ou un autre courriel ;
- récupération refusée à `service_role`, sans la phrase de confirmation ou sans TOTP, puis acceptée avec révocation des anciennes sessions ;
- Supabase Auth ou base en panne = 503, jamais d'accès ;
- mot de passe faux ; ajout du TOTP au premier passage.

## Prix à vie (199,00 $ CA)
| Test | Résultat |
|---|---|
| App, télé et serveur ont les mêmes montants (19 900 cents à vie, autres inchangés) | Réussi |
| `Plan.lifetime.price` = « 199,00 $ CA » | Réussi |
| Prix Stripe à 39,99 $, autre devise, récurrent ou archivé : vente refusée | Réussi |
| Ancien paiement mensuel remboursé : accès à vie gardé ; paiement à vie remboursé : retiré | Réussi |

## Non testé (impossible ici)
- **Vrai Supabase Auth** (connexion, TOTP, révocation) : simulé dans les tests de l'app ; le schéma
  `auth` est imité dans la base de test. Je n'ai pas accès au projet Supabase de Canalix.
- Aucun déploiement, aucune migration appliquée, aucune initialisation réelle.
- Aucun paiement réel ni en mode test à 199 $ (Stripe, Apple, Google) ; prix des consoles non vérifiés.
- Aucun appareil physique (geste sur le logo avec une vraie télécommande Android TV, Trousseau réel).

## Intégration continue (2e partie)
Exécution 47247897976 (lancée à la main sur la branche `v3.2-admin`, commit `ec472a3`) :
- analyse et tests : réussi ;
- serveur (dont PostgreSQL) : réussi ;
- compilation de contrôle (APK debug en mode test) : réussie ;
- Android, Windows, Mac et iPhone, télés : échec **voulu** au contrôle « CONFIGURATION DE PRODUCTION INCOMPLETE ».
