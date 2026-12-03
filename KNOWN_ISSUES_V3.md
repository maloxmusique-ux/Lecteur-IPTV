# Problèmes connus V3

| # | Problème | Gravité | Effet | Ce qu'il faut faire |
|---|---|---|---|---|
| K1 | Aucune clé publique inscrite (`lib/config/license_keys.dart` et `tv/js/config.js` vides). | Bloquant pour la vente | Les compilations de production échouent ; une app compilée localement refuse tout accès. | Lancer `bash tool/generate_license_keys.sh` sur le Mac, mettre la clé privée dans Supabase. |
| K2 | Rien n'est déployé sur Supabase (migrations V2 et V3, 4 fonctions). | Bloquant pour la vente | Le serveur en ligne est l'ancienne version : ses licences ne sont pas vérifiables par la V3. | DEPLOYMENT_V3.md. |
| K3 | Stripe, App Store Connect et Google Play non configurés. | Bloquant pour la vente | Aucun paiement réel possible. | DEPLOYMENT_V3.md. |
| K4 | Secret d'appareil en clair (préférences et fichier). | Moyenne | Copier ces fichiers depuis un appareil déverrouillé clone sa licence. | Trousseau iOS / Keystore Android (`flutter_secure_storage`). |
| K5 | Réinstaller l'app hors ligne donne un nouvel essai local de 7 jours. | Faible | Essai prolongé sans Internet (inutile pour de l'IPTV). | Accepté. |
| K6 | Statistiques du portail calculées en mémoire. | Moyenne | Lent au delà de quelques dizaines de milliers d'appareils. | Vue SQL agrégée. |
| K7 | Pas de limite générale de requêtes sur `license`. | Faible | Coût en cas d'abus. | Compteur par IP ou limite Supabase. |
| K8 | Enregistreur maison en HTTP, code dans l'adresse des fichiers. | Moyenne | Lisible sur le réseau local. | Accepté pour un réseau domestique ; ne pas l'exposer à Internet. |
| K9 | Télé : pas de recherche globale, pays favoris, diagnostic, arrêt intelligent des tentatives. | Moyenne | Fonctions absentes sur Samsung et LG. | À porter en JavaScript. |
| K10 | Revenus App Store et Google Play absents du portail. | Faible | Revenus à lire dans App Store Connect et la Play Console. | Ajouter les montants aux notifications. |
| K11 | Le bogue du match qui saccade n'est pas identifié. | Moyenne | Détails manquants (chaîne, appareil). | Lancer Diagnostic pendant le match et envoyer le rapport. |
| K12 | Aucun test sur appareil réel de la V3. | Élevée | Comportement réel non prouvé. | RELEASE_CHECKLIST_V3.md, section « Appareils ». |
| K13 | Code consommé avant `grantAccess` (redeem). | Faible | Code perdu dans un cas rare. | Transaction SQL unique. |
| K14 | Achats Apple « Sandbox » acceptés par défaut. | Faible | Testeurs TestFlight sans payer. | `APPLE_ACCEPT_SANDBOX=0` après la validation d'Apple, si voulu. |
