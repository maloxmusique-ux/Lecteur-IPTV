# Sécurité Canalix V3.1

Complète SECURITY_V3.md (règles des licences signées inchangées). Ce qui change :

## 1. Identité de l'appareil

| Plateforme | Où est le secret | Après désinstallation | Limites réelles |
|---|---|---|---|
| iPhone, iPad | Trousseau, « cet appareil seulement », accessible après le 1er déverrouillage | Gardé (pas de nouvel essai) | Lisible sur un appareil « jailbreaké ». Pas copié par une sauvegarde iCloud vers un autre appareil. |
| Mac | Trousseau (sans partage de trousseau) | Gardé | Lisible par un logiciel qui a l'accès au trousseau de la session. |
| Android | Chiffré avec une clé du Keystore | Effacé | Lisible sur un appareil « rooté ». Une restauration de sauvegarde sur un autre appareil ne peut pas le déchiffrer (nouvelle identité). |
| Windows | Protection des données Windows (DPAPI) | Selon le désinstalleur | Lisible par tout logiciel lancé par le même utilisateur Windows. |
| Samsung, LG | Stockage local de l'app télé (non chiffré) | Effacé | Aucun stockage sécurisé accessible aux apps web de ces télés (l'ancienne API Tizen KeyManager est abandonnée depuis Tizen 5.5). Protection : contrôles du serveur. |

**Une identité logicielle n'est jamais impossible à cloner.** Le stockage sécurisé empêche les
copies simples (fichiers, sauvegardes, préférences). Le serveur limite le reste : essais par réseau,
transferts d'achats boutique (3 par 30 jours), un appareil par licence.

Panne du stockage sécurisé : l'app n'écrit rien en clair. Elle garde une ancienne identité déjà
présente (pas de déconnexion) ou crée une identité en mémoire pour la session, et affiche un message.

## 2. Essai gratuit

1. L'identité persiste (Trousseau sur iPhone et Mac).
2. L'app envoie une **empreinte** d'un identifiant d'installation du système (jamais la valeur) :
   ANDROID_ID, MachineGuid, UUID du Mac. Le serveur la hache encore une fois avant de la garder.
3. Essai refusé si l'identifiant ou l'empreinte a déjà eu un essai.
4. Par réseau (empreinte IP) : 3 nouveaux essais par 24 h, 6 par 30 jours.
5. La fin d'essai est fixée par le serveur (heure du serveur) ; l'horloge locale ne la change pas.
6. Appareil remplacé : pas de nouvel essai, mais l'achat boutique se restaure, et une licence Stripe
   ou offerte se transfère depuis le portail (« Transférer »).

Limites : une remise à zéro d'Android, une réinstallation de Windows ou un autre réseau donnent un
nouvel essai possible. Les télés n'ont pas d'identifiant d'installation lisible ici.

## 3. Clé de signature

- `LICENSE_ED25519_PRIVATE_KEY` **obligatoire** : sans elle, ou invalide, la fonction répond
  `503 {"error":"license_key_missing"|"license_key_invalid"}` et ne crée aucune licence. Il n'y a
  plus aucune clé de secours dérivée de `SUPABASE_SERVICE_ROLE_KEY`.
- `LICENSE_ED25519_PUBLIC_KEY` (conseillé) : si présent et différent de la clé publique calculée,
  refus `license_key_mismatch` (erreur de copie détectée dès le premier appel).
- La clé n'apparaît dans aucun message ni journal (testé).
- La clé réelle n'est générée que par le propriétaire, sur son Mac (`tool/generate_license_keys.sh`).

## 4. Codes cadeaux

`redeem_and_grant` (SQL, une transaction) : verrou sur le code et l'appareil, vérifications,
consommation, licence. Si quoi que ce soit échoue, rien n'est consommé. Testé sur PostgreSQL 16 réel
avec des demandes simultanées.

## 5. Limites de requêtes

`hit_rate_limit` (SQL, une instruction atomique) :
- licences : 120 / min par adresse, 30 / min par appareil, 6000 / min au total ;
- portail : 120 / min par adresse, 600 / min au total (en plus du blocage des connexions ratées).
Les limites par appareil et au total ne dépendent d'aucun en-tête HTTP. La limite par adresse
dépend des en-têtes posés par l'infrastructure (`cf-connecting-ip`, `x-real-ip`, dernier élément de
`x-forwarded-for`) : à vérifier après le déploiement (DEPLOYMENT_V3_1, étape 6).

## 6. Enregistreur maison

- Réseau local seulement (adresses privées, lien local, boucle locale) ; le reste reçoit 403.
- Code de jumelage dans l'en-tête `x-canalix-key` seulement.
- Fichiers : jeton HMAC (clé = code), lié à un fichier, valable 6 h ; changer le code annule tout.
  Un jeton ne peut pas être à usage unique (le lecteur vidéo relit le fichier par morceaux).
- Pas de HTTPS : aucune autorité ne délivre de certificat reconnu pour une adresse locale, et les
  télés refusent les certificats auto-signés. Ne jamais ouvrir le port 8765 vers Internet.

## 7. Paiements

`decideSubscription` (pure, testée) : un abonnement terminé ne modifie jamais une licence qui
n'est pas la sienne ; un accès à vie ou un achat boutique actif n'est jamais remplacé ; même état
reçu deux fois = même résultat. Le webhook relit l'abonnement chez Stripe à chaque événement :
l'ordre d'arrivée ne compte pas. Événements réservés avant traitement (testé : 10 livraisons
simultanées, 1 seule réservée). Aucun accès sans réponse signée du serveur.
