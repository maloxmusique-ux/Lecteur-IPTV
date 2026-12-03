# Sécurité Canalix V3

Remplace SECURITY_V2.md pour tout ce qui suit.

## Règle principale

**Hors mode test, aucune licence non signée n'est jamais acceptée**, sur aucune plateforme.

| Situation | App (iOS, Android, Mac, Windows) | Télé (Samsung, LG) |
|---|---|---|
| Mode test | Seulement avec `--dart-define=CANALIX_TEST_MODE=true` | Seulement avec `testMode: true` dans `tv/js/config.js` |
| Aucune clé publique | Aucun accès, aucun appel au serveur, message « version mal configurée » | Idem (et si tweetnacl manque) |
| Réponse du serveur non signée ou mal signée | Refusée | Refusée |
| Licence d'un autre appareil | Refusée | Refusée |
| Licence signée expirée ou révoquée | Accès arrêté | Accès arrêté |
| Licence plus ancienne que celle connue (rejeu) | Refusée | Refusée |
| Cache local modifié | Ignoré (seule la licence signée compte) | Idem |
| Hors ligne | 7 jours après l'heure **signée** de la licence | Idem |
| Heure de l'appareil reculée de plus d'1 h | « Connecte-toi à Internet » | Idem |
| Grâce de 3 jours (renouvellement Stripe) | Seulement si `r` est signé | Idem |
| Achat App Store / Google Play | Accès seulement après la réponse signée du serveur, qui a vérifié l'achat | Pas de boutique |
| Jamais vérifié, hors ligne | Essai local de 7 jours depuis le 1er lancement | Idem |

Les tests correspondants : `test/license_service_test.dart` (16), `test/license_token_test.dart` (5),
`tv/test/license.test.js` (18).

## Compilation de production

`tool/check_release_config.py` refuse la compilation (CI et `tv/build.sh`) si :
- `lib/config/license_keys.dart` ne contient aucune clé ;
- `tv/js/config.js` ne contient aucune clé ou des clés différentes ;
- une clé ne fait pas 32 octets ;
- la télé est en mode test.

Une compilation locale (Xcode, `flutter run`) n'exécute pas ce script ; elle reste protégée à
l'exécution : sans clé, l'app bloque tout accès.

## Clés

- Paire Ed25519 générée sur le Mac : `bash tool/generate_license_keys.sh`.
- Clé privée : fichier `~/Documents/Canalix-cle-licence-PRIVEE.txt` (droits 600, jamais affichée),
  à copier dans le secret Supabase `LICENSE_ED25519_PRIVATE_KEY`, puis à ranger dans un
  gestionnaire de mots de passe. Jamais dans le dépôt, un courriel ou une conversation.
- Clé publique : ajoutée automatiquement à `lib/config/license_keys.dart` et `tv/js/config.js`.
- Chaque licence contient `k`, identifiant de la clé qui l'a signée.
- Sans `LICENSE_ED25519_PRIVATE_KEY`, le serveur se rabat sur la clé dérivée de la clé
  service_role (déconseillé : elle ne correspondra pas à la clé publique de l'app).

### Rotation planifiée (sans bloquer les clients)
1. Générer une nouvelle paire (déplacer l'ancien fichier privé d'abord). Le script **ajoute** la
   nouvelle clé publique à la liste, l'ancienne reste.
2. Publier l'app et la télé avec les deux clés. Attendre que la plupart des appareils soient à jour.
3. Remplacer `LICENSE_ED25519_PRIVATE_KEY` dans Supabase par la nouvelle clé privée.
4. À la version suivante, retirer l'ancienne clé publique.
Un appareil resté sur une version sans la nouvelle clé perd l'accès après 7 jours hors ligne au plus
et doit être mis à jour.

## Serveur

- Adresse IP : `cf-connecting-ip`, puis `x-real-ip`, puis le **dernier** élément de
  `x-forwarded-for` (le premier est fixé par le client).
- Essais : 1 par identifiant (empreinte gardée), 5 par adresse IP par 24 h.
- Stripe : signature obligatoire ; événement réservé avant traitement (clé primaire), libéré
  en cas d'erreur ; accès à vie seulement si payé ; remboursement complet et contestation
  retirent l'accès ; grâce de 3 jours comptée depuis la fin de la période payée ; prix
  vérifiés (montant, CAD, période) avant chaque paiement.
- Apple : chaîne de certificats jusqu'à la racine figée, ES256, app, produit ; Sandbox acceptée
  par défaut (refusable avec `APPLE_ACCEPT_SANDBOX=0`).
- Google : état toujours relu chez Google.
- Portail : mot de passe (10+ caractères), TOTP optionnel non réutilisable, blocage 10/15 min par
  adresse et 50 au total, session de 12 h révocable (« Se déconnecter partout »), journal 2 ans.
- Base : RLS partout, aucun droit `anon` / `authenticated`, aucune requête SQL construite à la main.

## Risques restants

Voir KNOWN_ISSUES_V3.md : secret d'appareil en clair (clonage possible), réinstallation hors ligne
(nouvel essai local), statistiques du portail en mémoire, enregistreur maison en HTTP, absence de
limite générale de requêtes.
