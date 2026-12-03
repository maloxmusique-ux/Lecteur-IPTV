# Liste de contrôle avant publication V3.1

Cocher seulement ce qui a été fait et vu.

## Code et tests
- [ ] `bash tool/verify.sh` : toutes les suites réussies, 0 fichier modifié sans commit, commit noté
- [ ] Le commit publié = le commit du rapport
- [ ] `python3 tool/check_release_config.py` : « Configuration de production OK »
- [ ] CI verte sur ce commit (y compris compilations de production)

## Serveur
- [ ] Sauvegarde, migrations V2, V3, V3.1
- [ ] Secrets : clé privée, clé publique, mot de passe du portail, TOTP
- [ ] `?pubkey` = clé de l'app ; sans clé privée, 503 explicite (tester avant d'ajouter le secret)
- [ ] En-têtes d'adresse IP vérifiés (DEPLOYMENT_V3_1, étape 6)
- [ ] Portail : connexion, TOTP, mauvais mot de passe, pagination, transfert, « Se déconnecter partout »

## Paiements (mode test)
- [ ] Stripe : réussi, refusé, abandonné, remboursé, contesté, renvoi du même événement, changement de forfait, retard de paiement
- [ ] Apple Sandbox : achat, restauration, autre appareil, remboursement
- [ ] Google testeur : achat, restauration, remboursement
- [ ] Code cadeau : utilisation, double utilisation, limite atteinte

## Appareils réels
- [ ] iPhone : migration d'une identité V2 (même identifiant après la mise à jour), réinstallation sans nouvel essai
- [ ] Android : identité, réinstallation (essai refusé grâce à l'indice), lecture, enregistrement app fermée
- [ ] Mac, Windows : identité dans le trousseau / DPAPI, lecture, enregistreur maison (jeton, réseau local)
- [ ] Samsung, LG : télécommande sur Accueil, Rechercher, Pays favoris, Diagnostic, Réglages, Retour ; lecture ; paiement par code QR
- [ ] Match en direct 30 min ; diagnostic si saccades
- [ ] Hors ligne 7 jours (horloge avancée) ; heure reculée

## Boutiques
- [ ] Nom légal de l'éditeur, politique à jour en ligne, produits aux bons prix, captures, 12 testeurs Google 14 jours
