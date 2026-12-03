# Liste de contrôle avant publication V3.2

Cocher seulement ce qui a été fait et vu. Tant qu'une case des sections Serveur, Paiements ou
Appareils réels n'est pas cochée, Canalix n'est pas prête à la vente.

## Code et tests
- [ ] `bash tool/verify.sh` : toutes les suites réussies, 0 fichier modifié sans commit
- [ ] Le commit publié = le commit du rapport
- [ ] `python3 tool/check_release_config.py` : « Configuration de production OK »
- [ ] CI verte sur ce commit, y compris les compilations de production

## Serveur
- [ ] Sauvegarde, puis migrations V2, V3, V3.1, V3.2
- [ ] Secrets : clé privée, clé publique, mot de passe du portail, TOTP
- [ ] `?pubkey` = clé de l'app ; sans clé privée, 503 explicite
- [ ] Limite sans contournement : 503 `rate_limit_unavailable` quand la base refuse (projet de test)
- [ ] En-têtes d'adresse IP vérifiés (DEPLOYMENT_V3_2, étape 6)
- [ ] Portail :
  - [ ] connexion, TOTP, mauvais mot de passe ;
  - [ ] pagination ;
  - [ ] activation (deux fois de suite = durées cumulées) ;
  - [ ] transfert, « Se déconnecter partout » ;
  - [ ] filtre « Suspendus » et levée.

## Paiements (mode test)
- [ ] Stripe :
  - [ ] réussi, refusé, abandonné ;
  - [ ] remboursé, contesté ;
  - [ ] même événement renvoyé ;
  - [ ] changement de forfait, retard de paiement ;
  - [ ] transfert puis renouvellement (rattaché au nouvel appareil).
- [ ] Apple Sandbox : achat, restauration, autre appareil, remboursement
- [ ] Google testeur : achat, restauration, remboursement
- [ ] Code cadeau :
  - [ ] utilisation, double utilisation, limite atteinte ;
  - [ ] refus sur un abonnement actif.

## Appareils réels
- [ ] iPhone et iPad :
  - [ ] mise à jour depuis la V3.1 : identité gardée, listes IPTV toujours là (clé du coffre migrée) ;
  - [ ] réinstallation sans nouvel essai.
- [ ] Android, Android TV, Fire Stick :
  - [ ] identité, réinstallation (essai refusé) ;
  - [ ] lecture ;
  - [ ] enregistreur maison app fermée.
- [ ] Mac, Windows :
  - [ ] identité et coffre dans le trousseau / DPAPI ;
  - [ ] lecture ;
  - [ ] enregistreur maison : code faux 10 fois depuis un appareil, un autre appareil continue.
- [ ] Coffre sans trousseau (si un appareil le permet) : avertissement affiché, rien d'enregistré en clair.
- [ ] Samsung, LG :
  - [ ] télécommande sur Accueil, Rechercher, Pays favoris, Diagnostic, Réglages, Retour ;
  - [ ] lecture ;
  - [ ] paiement par code QR ;
  - [ ] même identifiant copié sur une télé d'un autre réseau : suspension, puis levée par le portail.
- [ ] Match en direct 30 min : diagnostic copié et lu (décodeur, affichage, cadence)
- [ ] Hors ligne 7 jours (horloge avancée) ; heure reculée

## Boutiques
- [ ] Nom légal de l'éditeur
- [ ] Politique de confidentialité à jour en ligne (version du 3 décembre 2026)
- [ ] Produits aux bons prix
- [ ] Captures d'écran
- [ ] 12 testeurs Google pendant 14 jours
