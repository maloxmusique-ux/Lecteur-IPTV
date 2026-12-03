# Problèmes connus V3.2

| # | Problème | Gravité | Effet | Suite |
|---|---|---|---|---|
| K1 | Aucune clé publique de licence inscrite. | Bloquant pour la vente | Compilations de production refusées (voulu) ; une app compilée localement en release refuse tout accès. | Le propriétaire lance `bash tool/generate_license_keys.sh` sur son Mac (DEPLOYMENT_V3_2, étape 2). |
| K2 | Rien n'est déployé sur Supabase (migrations V2, V3, V3.1, V3.2 ; 4 fonctions). | Bloquant | Le serveur en ligne est l'ancienne version, sans les corrections V3.x. | DEPLOYMENT_V3_2. |
| K3 | Stripe, App Store Connect, Google Play non configurés. | Bloquant | Aucun paiement réel possible. | DEPLOYMENT_V3_2, étape 7. |
| K4 | Aucun essai sur appareil réel de la V3.2 (téléphones, tablettes, ordinateurs, télés, boîtiers). | Élevée | Trousseau, Keystore, DPAPI, lecture réelle, télécommande, enregistreur non prouvés sur matériel. | RELEASE_CHECKLIST_V3_2. |
| K5 | Télés : secret de l'appareil dans le stockage local non chiffré (limite de Tizen et webOS). | Moyenne | Copiable sur une télé en mode développeur. Une copie sur un autre réseau est suspendue ; une copie dans la même maison ne l'est pas. | Accepté, documenté (SECURITY_V3_2, section 3). |
| K6 | Suspension des télés : faux positif possible (VPN qui change de serveur, adresse qui change souvent). | Faible | Client légitime bloqué jusqu'à la levée par le support. | Seuil `TV_NETWORKS_PER_DAY` réglable ; bouton « Lever la suspension ». |
| K7 | Nouvel essai possible après remise à zéro Android, réinstallation de Windows ou depuis un autre réseau. | Faible | Essai répété avec effort. | Accepté. |
| K8 | Enregistreur maison sans HTTPS. | Moyenne | Trafic lisible sur le même réseau Wi-Fi. | Limite technique, documentée. |
| K9 | Limite par adresse IP dépendante des en-têtes de l'infrastructure Supabase. | Moyenne | Si l'en-tête n'est pas fiable, la limite par adresse se contourne (celles par appareil et au total restent) et la détection des télés copiées compte mal les réseaux. | Vérifier après déploiement (DEPLOYMENT_V3_2, étape 6). |
| K10 | Revenus App Store et Google Play absents du portail (le portail le dit). | Faible | À lire dans les consoles des boutiques. | Ajouter les montants des notifications. |
| K11 | Le bogue du match qui saccade n'est pas reproduit. | Moyenne | Le diagnostic est plus précis mais la cause réelle reste inconnue. | Pendant un match : Diagnostic, copier le rapport, l'envoyer. |
| K12 | Navigation télé testée dans jsdom, pas sur une télé. | Moyenne | Différences possibles sur Tizen et webOS. | Essai réel. |
| K13 | App télé en français et anglais seulement (l'app principale a 4 langues). | Faible | Espagnol et portugais absents sur Samsung et LG. | Traduire les ~160 textes de `tv/js/i18n.js`. |
| K14 | Base en panne : les apps reçoivent 503 (voulu) et vivent sur leur dernière licence signée. | Faible | Après 7 jours sans serveur, plus de lecture. | Surveiller la base. |
| K15 | Coffre en état `legacyFile` (ancien fichier de clé, trousseau en panne) : identifiants lisibles sans protection du système. | Faible | Rare : seulement si le trousseau ne répond plus et qu'un fichier d'une ancienne version existe. | Avertissement affiché ; migration retentée à chaque lancement. |
| K16 | Retrait d'un accès Stripe (« Retirer ») : arrêt Stripe puis mise à jour de la licence, sans transaction commune. | Faible | Si la base échoue après l'arrêt Stripe, la licence reste active jusqu'à sa date ; l'action peut être refaite. | Accepté. |

Corrigés depuis la V3.1 : ancien K7 (clé du coffre dans un fichier), K8 (blocage global de
l'enregistreur), K13 (activation non atomique). Voir AUDIT_V3_2.md.
