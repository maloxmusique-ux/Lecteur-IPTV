# Politique de confidentialité de Canalix

Dernière mise à jour : 3 décembre 2026

Canalix est un lecteur vidéo. Il ne fournit aucune chaîne ni aucun contenu : tu y ajoutes
tes propres sources (liste M3U ou compte Xtream) obtenues auprès de ton fournisseur.
Nous avons conçu l'app pour connaître le moins de choses possible sur toi.

## Ce qui reste sur ton appareil (et que nous ne voyons jamais)

- Tes sources : adresses des listes, noms d'utilisateur et mots de passe Xtream.
  Ils sont **chiffrés** (AES-256-GCM). La clé est rangée dans le trousseau sécurisé
  du système : Keystore sur Android, Trousseau sur iPhone et Mac, protection des données
  de Windows.
- Ce que tu regardes, tes favoris, ta liste « À regarder », tes reprises de lecture,
  tes rappels, tes enregistrements, tes profils et tes réglages.
- Le guide des programmes, téléchargé directement depuis ton fournisseur.

Rien de tout cela n'est envoyé à nos serveurs. La vidéo va directement de ton fournisseur
à ton appareil.

## Ce que notre serveur connaît

Pour gérer l'essai gratuit et l'abonnement, l'app envoie à notre serveur :

| Donnée | Pourquoi |
|---|---|
| Un identifiant d'appareil généré par l'app (aléatoire, au format d'une adresse MAC, mais ce n'est jamais l'adresse de ton matériel) | Identifier l'appareil abonné |
| Une empreinte d'un code secret de l'appareil | Empêcher quelqu'un d'autre d'utiliser ton abonnement |
| Le système (Windows, Android, iPhone…) | Statistiques et aide technique |
| Ton forfait, ses dates, l'historique de tes paiements, le code cadeau utilisé | Savoir si l'app doit être débloquée |
| Pour un achat App Store ou Google Play : la preuve d'achat (transaction signée par Apple ou jeton Google Play), le produit, ses dates et son état (actif, annulé, remboursé) | Vérifier l'achat auprès d'Apple ou de Google, et qu'il ne débloque qu'un appareil à la fois |
| Une empreinte non réversible de ton adresse IP, gardée 30 jours (1 jour pour les compteurs de requêtes), liée à ton appareil | Limiter les essais gratuits créés en masse depuis une même connexion, bloquer les abus et repérer un identifiant de télé copié sur d'autres télés (utilisé sur plusieurs réseaux le même jour) |
| Une empreinte non réversible d'un identifiant d'installation du système (Android, Windows, Mac), jamais la valeur elle-même | Ne pas redonner l'essai gratuit après une réinstallation de l'app |
| Une empreinte non réversible de l'identifiant d'appareil et la date de fin de son essai | Empêcher qu'un même appareil recommence l'essai gratuit |

Nous ne demandons ni ton nom, ni ton courriel, ni ton numéro de téléphone pour utiliser l'app.

## Paiements

- **App Store et Google Play** : le paiement est fait par Apple ou Google avec ton compte.
  Nous ne recevons ni ton nom, ni ton courriel, ni tes informations de paiement.
  L'app envoie à notre serveur la preuve d'achat que la boutique lui donne, et le serveur la
  vérifie auprès d'Apple ou de Google (y compris les renouvellements et les remboursements).
- **Téléchargement direct** : les paiements sont traités par **Stripe**. Nous ne voyons
  jamais ton numéro de carte. Stripe nous transmet seulement le montant, la date, le forfait
  et un lien vers ton reçu. Stripe peut te demander ton courriel pour t'envoyer le reçu :
  voir https://stripe.com/fr-ca/privacy.

## Connexion protégée (VPN)

Si tu choisis d'utiliser ton propre VPN dans Canalix, ses informations de connexion
restent chiffrées sur ton appareil. Ton trafic passe alors par ton fournisseur VPN,
selon sa propre politique de confidentialité.

## Ce que nous ne faisons pas

- Aucune publicité, aucun pistage, aucun outil d'analyse tiers dans l'app.
- Aucun compte à créer : nous ne demandons ni nom, ni courriel, ni mot de passe.
- Nous ne vendons ni ne louons aucune donnée.
- Nous ne savons pas quelles chaînes ou quels films tu regardes.

## Sauvegarde

Le bouton « Sauvegarder » des réglages crée un fichier qui contient tes sources
**en clair** (pour pouvoir les restaurer sur un autre appareil). Garde ce fichier pour toi.
La licence n'y figure jamais : elle reste liée à l'appareil.

## Conservation et suppression

Les données de licence sont gardées tant que l'appareil est actif. Tu peux tout supprimer
toi-même, à tout moment, dans l'app : **Réglages > Supprimer mes données**. Cela efface
immédiatement, sur notre serveur, l'identifiant de l'appareil, l'essai, l'abonnement,
l'historique des paiements et les codes utilisés, puis tout ce que Canalix garde sur
l'appareil (listes, mots de passe, favoris, réglages et, si tu le choisis, les enregistrements).
Un abonnement par carte (Stripe) est arrêté au même moment. Un abonnement App Store ou
Google Play se résilie dans ton compte Apple ou Google.

Ce qui reste après la suppression, sans aucun lien avec l'appareil :

- le montant, le forfait et la date des paiements, jusqu'à 6 ans (obligations comptables) ;
- les empreintes non réversibles de l'identifiant et de l'installation, avec la date de fin de
  l'essai (pour qu'il ne recommence pas) ;
- l'état d'un achat App Store ou Google Play (produit, dates, remboursé ou non), pour que tu
  puisses le restaurer sur un nouvel appareil ;
- le journal des actions faites dans le portail d'administration (gardé 2 ans au plus) et les
  tentatives de connexion au portail (30 jours).

Si tu n'as plus accès à l'app,
écris à support@canalixtv.com avec l'identifiant d'appareil affiché dans Réglages > Abonnement :
nous supprimons tes données sous 30 jours.

## Où sont les données

Le serveur de licences est hébergé par **Supabase, aux États-Unis (Virginie, AWS us-east-1)**.
Les renseignements décrits plus haut (identifiant d'appareil aléatoire, forfait, dates,
historique des paiements) sont donc **communiqués à l'extérieur du Québec et du Canada**.
Ils sont limités au strict nécessaire, chiffrés pendant le transport (HTTPS) et au repos,
et ne sont accessibles qu'aux fonctions du serveur et à l'administrateur de Canalix.
Les paiements sont traités par Apple, Google ou Stripe, qui peuvent aussi conserver des
données hors du Canada selon leurs propres politiques.

Tes listes, tes mots de passe IPTV et ce que tu regardes ne quittent jamais ton appareil.

Canalix applique la Loi 25 du Québec et la LPRPDE (Canada). Tu peux demander l'accès à tes
renseignements, leur rectification ou leur suppression (voir plus haut), ou porter plainte
auprès de la Commission d'accès à l'information du Québec.

## Contact

Responsable de la protection des renseignements personnels : support@canalixtv.com
