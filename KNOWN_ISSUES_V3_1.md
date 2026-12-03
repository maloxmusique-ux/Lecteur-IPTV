# Problèmes connus V3.1

| # | Problème | Gravité | Effet | Suite |
|---|---|---|---|---|
| K1 | Aucune clé publique inscrite. | Bloquant pour la vente | Compilations de production refusées ; une app compilée localement refuse tout accès. | `bash tool/generate_license_keys.sh` sur le Mac. |
| K2 | Rien n'est déployé sur Supabase (migrations V2, V3, V3.1 ; 4 fonctions). | Bloquant | Le serveur en ligne est l'ancienne version. | DEPLOYMENT_V3_1. |
| K3 | Stripe, App Store Connect, Google Play non configurés. | Bloquant | Aucun paiement réel. | DEPLOYMENT_V3_1. |
| K4 | Aucun test sur appareil réel de la V3.1 (téléphones, ordinateurs, télés). | Élevée | Comportement réel non prouvé (lecture, trousseau, ANDROID_ID, télécommande). | RELEASE_CHECKLIST_V3_1. |
| K5 | Télés : secret de l'appareil dans le stockage local non chiffré. | Moyenne | Copiable sur une télé en mode développeur. | Limite de la plateforme ; contrôles serveur. |
| K6 | Nouvel essai possible après remise à zéro Android, réinstallation de Windows, ou depuis un autre réseau. | Faible | Essai répété avec effort. | Accepté ; le support peut révoquer. |
| K7 | `lib/services/vault.dart` : sans trousseau, la clé du coffre des identifiants IPTV va dans un fichier privé sans avertissement visible. | Moyenne | Identifiants IPTV moins protégés sur un appareil sans trousseau. | Afficher l'état et proposer de ne pas mémoriser le mot de passe. |
| K8 | Enregistreur maison : blocage global de 10 min après 10 codes faux. | Faible | Un appareil du réseau local peut bloquer les autres. | Blocage par adresse. |
| K9 | Enregistreur maison sans HTTPS. | Moyenne | Trafic lisible sur le réseau local. | Limite technique, documentée. |
| K10 | Limite par adresse IP dépendante des en-têtes de l'infrastructure Supabase. | Moyenne | Si l'infrastructure ne pose pas d'en-tête fiable, la limite par adresse se contourne (les limites par appareil et totales restent). | Vérifier après déploiement (DEPLOYMENT_V3_1, étape 6). |
| K11 | Revenus App Store et Google Play absents du portail. | Faible | À lire dans les consoles des boutiques. | Ajouter les montants aux notifications. |
| K12 | Le bogue du match qui saccade n'est pas identifié. | Moyenne | Détails manquants. | Diagnostic pendant le match, envoyer le rapport. |
| K13 | `grantAccess` du portail (activation manuelle) n'est pas atomique comme les codes. | Faible | Deux activations simultanées par l'administrateur pourraient se chevaucher. | Utiliser une fonction SQL comme `redeem_and_grant`. |
| K14 | La navigation télé est testée dans jsdom, pas sur une télé : positions et touches simulées. | Moyenne | Différences possibles sur Tizen et webOS. | Essai réel. |
