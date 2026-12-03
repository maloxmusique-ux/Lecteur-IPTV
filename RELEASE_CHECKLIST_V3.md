# Liste de contrôle avant publication V3

Ne rien publier tant qu'une case reste vide. Cocher seulement ce qui a été fait et vu.

## Sécurité
- [ ] `python3 tool/check_release_config.py` affiche « Configuration de production OK »
- [ ] `GET .../license?pubkey` = clé de `lib/config/license_keys.dart`
- [ ] Le fichier privé n'est pas dans le dépôt (`git ls-files | grep -i PRIVEE` ne renvoie rien)
- [ ] `ADMIN_PASSWORD` (10+ caractères) et `ADMIN_TOTP_SECRET` configurés
- [ ] `GOOGLE_SERVICE_ACCOUNT` configuré avant toute version Google Play
- [ ] Aucune compilation publiée avec `CANALIX_TEST_MODE=true` ni `testMode: true`

## Serveur
- [ ] Sauvegarde du jour vérifiée
- [ ] Migrations V2 puis V3 exécutées
- [ ] 4 fonctions déployées depuis `supabase/bundle/`, Verify JWT désactivé
- [ ] Portail : connexion, code à 6 chiffres, mauvais mot de passe refusé, « Se déconnecter partout »

## Paiements (mode test de chaque service)
- [ ] Stripe : paiement réussi (mensuel), refusé (carte 4000 0000 0000 0002), abandonné (fermer la page)
- [ ] Stripe : à vie payé ; remboursement complet retire l'accès ; contestation retire l'accès
- [ ] Stripe : `stripe events resend` du même événement ne change rien (idempotence)
- [ ] Stripe : échec de renouvellement, accès 3 jours puis fin
- [ ] Stripe : un prix volontairement faux est refusé (« price_misconfigured »)
- [ ] Apple Sandbox : achat, restauration, autre appareil (transfert), remboursement (notification)
- [ ] Google (testeur de licence) : achat, restauration, remboursement depuis la Play Console

## Appareils (essais réels, à noter dans TEST_REPORT)
- [ ] iPhone : installation, essai, achat Sandbox, lecture direct, film, série, guide, rappel
- [ ] Android téléphone et Android TV : idem + enregistrement app fermée
- [ ] Mac et Windows : lecture, enregistrement, enregistreur maison
- [ ] Samsung et LG : installation en mode développeur, licence, paiement Stripe par code QR, lecture
- [ ] Match en direct : 30 minutes sans saccade, sinon rapport de diagnostic analysé
- [ ] Hors ligne : app coupée d'Internet, accès gardé, puis message après 7 jours (horloge avancée)

## Boutiques
- [ ] Nom légal de l'éditeur dans `lib/config/brand.dart` (`publisher`)
- [ ] Politique de confidentialité et conditions à jour en ligne
- [ ] Produits App Store et Google Play aux prix 2,99 / 7,99 / 12,99 / 19,99 / 39,99 $ CA
- [ ] Captures d'écran, description, classification d'âge
- [ ] Google Play : 12 testeurs pendant 14 jours terminés
