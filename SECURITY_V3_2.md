# Sécurité Canalix V3.2

Complète SECURITY_V3_1.md. Ce qui change :

## 1. Limite de requêtes : jamais d'accès par défaut

`checkLimits` (`supabase/functions/_shared/ratelimit.ts`) appelle `hit_rate_limit` pour chaque
limite (adresse, appareil, total). Seule la réponse `true` laisse passer.

| Situation | Licences | Portail |
|---|---|---|
| `true` partout | traité | traité |
| `false` | 429 `rate_limited` | 429 |
| erreur SQL, base injoignable, exception, réponse autre qu'un booléen | **503 `rate_limit_unavailable`** | **503** |

Le journal écrit seulement « limite de requêtes indisponible (type) » : ni clé, ni empreinte
d'adresse, ni message d'erreur brut. Les limites par appareil et au total ne dépendent d'aucun
en-tête HTTP ; celle par adresse dépend de l'infrastructure (à vérifier après déploiement).
Conséquence voulue : si la base est en panne, les apps reçoivent 503 et gardent leur dernière
licence signée (7 jours hors ligne au plus).

## 2. Coffre des identifiants IPTV

| État | Quand | Identifiants | Affichage |
|---|---|---|---|
| `secure` | clé dans le Trousseau (iPhone, iPad, Mac), le Keystore (Android), DPAPI (Windows), libsecret (Linux) | chiffrés AES-256-GCM, enregistrés | rien |
| `legacyFile` | stockage sécurisé en panne, ancien fichier `vault.key` (versions précédentes) présent | lisibles, **pas protégés par le système** ; une migration vers le trousseau est retentée à chaque lancement | avertissement + « Ne plus mémoriser » |
| `unavailable` | stockage sécurisé en panne, aucun fichier | **non enregistrés**, en mémoire jusqu'à la fermeture | avertissement |

Règles :
- aucune clé n'est jamais créée dans un fichier ;
- aucune écriture en clair (`encrypt` sans clé lève `VaultUnavailable`) ;
- migration de l'ancienne clé : copie dans le trousseau, relecture, comparaison, puis effacement du fichier ;
- ancien texte en clair : chiffré, relu, puis remplacé (sinon laissé tel quel et signalé) ;
- l'utilisateur peut choisir de ne rien mémoriser (Réglages > Sauvegarde > « Mémoriser mes identifiants IPTV »).

### Clé perdue : procédure de récupération
Cas : trousseau remis à zéro, restauration du système, copie de l'app vers un autre appareil.
1. Au lancement, les listes chiffrées illisibles sont copiées telles quelles sous
   `sources_unreadable` (et `proxy_v1_unreadable` pour le relais, à ressaisir dans Réglages). Rien n'est effacé.
2. Sources affiche : « Des listes enregistrées ne peuvent pas être lues... ».
3. L'utilisateur peut :
   - **Réessayer** : utile si le trousseau était seulement verrouillé ; les listes sont récupérées et fusionnées ;
   - ajouter sa liste de nouveau (les anciennes données restent de côté) ;
   - restaurer une sauvegarde Canalix (identifiants en clair dans le fichier, chiffrés avec la nouvelle clé) ;
   - **Supprimer les listes illisibles** (confirmation, définitif).
4. Une clé réellement perdue ne peut pas être reconstituée : c'est le but du chiffrement. Le
   support ne peut pas récupérer ces identifiants ; le fournisseur IPTV peut les redonner.

## 3. Identité des appareils et clones

| Plateforme | Secret | Contrôle serveur V3.2 |
|---|---|---|
| iPhone, iPad, Mac | Trousseau | réseaux comptés (portail), pas de suspension automatique (un téléphone change de réseau) |
| Android, Android TV, Fire Stick | Keystore | idem |
| Windows | DPAPI | idem |
| Samsung (Tizen), LG (webOS) | stockage local non chiffré | **plus de 4 réseaux différents en 24 h = suspension** |

Suspension : la licence signée devient « expirée » (aussi hors ligne), l'app et la télé affichent
« appareil suspendu », le portail montre l'appareil dans « Suspendus ». « Lever la suspension »
efface l'historique des réseaux de cet appareil (journalisé). Seuil réglable :
`TV_NETWORKS_PER_DAY`. Faux positif possible : télé derrière un VPN qui change de serveur, ou
fournisseur Internet qui change l'adresse plusieurs fois par jour.

Une copie utilisée sur le **même** réseau (même maison) n'est pas détectée : une seule licence
couvre alors plusieurs télés du même foyer. Limite acceptée et documentée.

## 4. Activation, transfert, codes : une transaction chacun

- `admin_grant` : verrou appareil puis licence ; durée ajoutée à un accès offert en cours ; refus
  `already_subscribed` si un accès payant (Stripe, App Store, Google Play) est actif, même sans
  renouvellement ; refus `already_lifetime` ; journal écrit dans la même transaction.
- `admin_transfer` : verrous des deux appareils dans l'ordre alphabétique (pas d'interblocage),
  achat boutique refusé (se restaure dans l'app), licence active de la cible jamais écrasée.
- `redeem_and_grant` : même refus que le portail pour un accès payant actif.
- Testé sur PostgreSQL 16 réel avec requêtes simultanées (TEST_REPORT_V3_2.md).

## 5. Licences : aucune exception en production

- Clé privée obligatoire côté serveur (503 sinon), signature Ed25519 vérifiée par l'app et la télé.
- `CANALIX_TEST_MODE` n'a plus aucun effet dans une compilation release.
- La télé refuse `testMode: true` à la compilation (`tool/check_release_config.py`).
- Le champ non signé `suspended` ne fait qu'afficher un message : il n'accorde ni ne retire jamais l'accès (testé).

## 6. Enregistreur maison

- Réseau local seulement, code dans l'en-tête `x-canalix-key`, jetons de fichier HMAC de 6 h liés à un fichier.
- Le jeton de fichier est dans l'adresse (`?t=`) car les lecteurs vidéo ne savent pas tous envoyer d'en-tête ; il expire et ne contient pas le code.
- Blocage **par adresse** : 10 codes faux = 10 min pour cette adresse (429). Plafond global :
  50 codes faux en 10 min sur tout le réseau = seules les adresses déjà jumelées passent.
- Changer le code annule les jetons et les adresses de confiance.
- **Pas de HTTPS** : aucune autorité ne délivre de certificat reconnu pour une adresse locale, et les
  télés refusent les certificats auto-signés. Le trafic est lisible par un appareil du même réseau
  Wi-Fi. Ne jamais ouvrir le port 8765 vers Internet.

## 7. Portail

Connexion (10 échecs par adresse ou 50 au total en 15 min = blocage), TOTP à usage unique,
session signée avec expiration, « Se déconnecter partout » (lecture obligatoire de la date de
révocation), pagination côté serveur, statistiques calculées par la base, boutons protégés du
double clic. Toutes les actions sensibles sont validées côté serveur.
