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
