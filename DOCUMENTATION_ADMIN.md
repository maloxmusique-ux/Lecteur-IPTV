# Portail administrateur Canalix

Adresse : https://maloxmusique-ux.github.io/Lecteur-IPTV/admin/ (s'ajoute à l'écran
d'accueil du téléphone comme une app).

## Connexion

1. L'adresse du serveur et la clé publique sont déjà remplies.
2. Entrer le mot de passe (secret `ADMIN_PASSWORD` de Supabase).
3. Si le code à 6 chiffres est activé (`ADMIN_TOTP_SECRET`), le champ apparaît : entrer le
   code de l'app d'authentification.
4. La session dure 12 heures. « Se déconnecter » efface la session de la page.

Après 10 essais ratés en 15 minutes, la connexion est bloquée 15 minutes.
Changer `ADMIN_PASSWORD` dans Supabase déconnecte toutes les sessions.

Le bouton « Essayer en mode démo » montre le portail avec de fausses données : rien n'est
envoyé au serveur.

## Tableau de bord

| Indicateur | Sens |
|---|---|
| Appareils installés | Appareils connus du serveur |
| Essais en cours | Essai pas fini et aucune licence |
| Accès actifs | Licences valides (payées, offertes, boutiques) |
| Abonnés payants | Stripe, App Store, Google Play |
| Accès à vie | Licences à vie actives |
| Accès offerts | Codes ou activations du portail |
| Expirés | Licences terminées |
| Revenus (mois, année, total, à vie, remboursé) | Paiements **Stripe** enregistrés, avant frais et taxes |
| Systèmes | Répartition par plateforme |

Les ventes App Store et Google Play se consultent dans App Store Connect et la Play Console.

## Codes cadeaux

- Durée : 1, 3, 6, 12 mois ou à vie.
- « Nombre de codes » : plusieurs codes d'un coup (50 au plus).
- « Personnes par code » : un code utilisable par plusieurs appareils (1000 au plus),
  chaque appareil une seule fois. La limite ne peut pas être dépassée.
- « Qui ? » : liste des appareils qui ont utilisé le code.
- « Désactiver » : plus personne ne peut l'utiliser ; ceux qui l'ont déjà gardent l'accès.

Un code ne s'applique pas à un appareil qui a un abonnement qui se renouvelle, ni à un
appareil déjà à vie.

## Licences

- **Activer un appareil** : entrer l'identifiant affiché dans l'app (Réglages > Abonnement),
  choisir la durée. Une durée s'ajoute à un accès offert en cours.
- **Historique** : système, dates, licence, paiements, codes, achats boutique, actions du
  portail sur cet appareil.
- **Changer la date de fin** (dans l'historique) : seulement pour un accès offert.
- **Retirer** :
  - accès offert : retiré tout de suite ;
  - accès Stripe : retiré tout de suite et l'abonnement Stripe est arrêté (plus aucun
    prélèvement). Le remboursement se fait dans Stripe si voulu ;
  - App Store / Google Play : impossible depuis le portail ; le remboursement se fait chez
    Apple ou Google, et l'accès s'arrête tout seul grâce aux notifications.
- Filtres : tous, payants, offerts, expirés ; recherche par identifiant.

## Journal des actions

Chaque connexion et chaque modification (codes, activations, retraits, dates) avec l'heure.
Gardé 2 ans. L'adresse IP n'est jamais en clair (empreinte).

## Ce qu'il ne faut pas faire

- Ne jamais mettre la clé service_role ni une clé Stripe secrète dans le portail.
- Ne jamais envoyer le mot de passe du portail par courriel ou message.
