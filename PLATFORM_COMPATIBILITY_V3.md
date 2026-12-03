# Compatibilité par plateforme V3

Légende :
- **A** fonctionnelle et testée automatiquement (logique testée, pas l'appareil) ;
- **C** compilée, mais non testée sur appareil ;
- **R** testée sur appareil réel ;
- **P** partiellement prise en charge ;
- **N** non prise en charge.

Aucune compilation ne vaut validation complète. Seul essai réel connu : l'app V2 installée et
lancée sur un iPhone 15 Pro le 2 décembre 2026 (ouverture vérifiée, pas de parcours complet testé).

| Fonction | iPhone / iPad | Android | Android TV / Fire Stick | Mac | Windows | Samsung (Tizen) | LG (webOS) |
|---|---|---|---|---|---|---|---|
| Ouverture de l'app | R (V2) | C | C (APK ; Fire Stick non essayé) | C | C | C (paquet) | C (paquet) |
| Licence signée obligatoire | A | A | A | A | A | A | A |
| Achat boutique vérifié par le serveur | A (serveur) / C (app) | A (serveur) / C (app) | P (Google Play TV) | C | N (Stripe) | N (Stripe) | N (Stripe) |
| Paiement Stripe | N (interdit sur iPhone) | C (APK hors boutique) | C | C | C | C | C |
| Listes M3U et Xtream | A (analyseurs) / C | A / C | A / C | A / C | A / C | C | C |
| Lecture direct, films, séries | C | C | C | C | C | C | C |
| HLS, MPEG-TS | C (libmpv) | C | C | C | C | C (lecteur de la télé, hls.js) | C |
| H.264, MPEG-2 | C | C | C | C | C | P (selon la télé) | P (selon la télé) |
| H.265 (HEVC) | C (matériel selon l'appareil) | P (selon l'appareil) | P | C | P (selon la carte graphique) | P | P |
| AV1 | P (iPhone 15 Pro et plus) | P | P | P (Apple M3 et plus) | P | N (vérifier par modèle) | N (vérifier par modèle) |
| Sous-titres, pistes audio | C | C | C | C | C | P | P |
| Reconnexion et arrêt (DRM, 403) | A | A | A | A | A | P (sans arrêt intelligent) | P |
| Diagnostic du flux | A / C | A / C | A / C | A / C | A / C | N | N |
| DRM (Widevine, FairPlay) | N (signalé, jamais contourné) | N | N | N | N | N | N |
| Guide (XMLTV), rappels | A / C | A / C | A / C | A / C | A / C | P | P |
| Recherche globale, pays favoris | A / C | A / C | A / C | A / C | A / C | N | N |
| Enregistrement app ouverte | C | C | C | C | C | N | N |
| Enregistrement app fermée | N (iOS l'interdit) | C (service) | C | N (app ouverte) | C (tâche planifiée) | N | N |
| Enregistreur maison (serveur) | N | C | C | C | C | N | N |
| Enregistreur maison (client) | C | C | C | C | C | C | C |
| Nettoyage, espace disque, chevauchements | A | A | A | A | A | N | N |
| Contrôle parental | C | C | C | C | C | P | P |
| Multi-écran | C | C | P | C | C | N | N |
| Mini-lecteur (PiP) | C | C | P | P | N | N | N |
| Diffusion (AirPlay, Chromecast) | C | C | N | C | N | N | N |

## Contraintes connues

- **iOS** : pas d'enregistrement en arrière-plan ; pas de Stripe (règles Apple) ; la libmpv iOS n'a
  pas le filtre audio `volume` (l'app s'adapte).
- **Tizen / webOS** : application web ; codecs du lecteur de la télé ; pas d'enregistrement
  local ; Ed25519 par tweetnacl (pur JavaScript, fonctionne sans WebCrypto Ed25519).
- **Fire Stick** : APK Android installable à la main ; pas de Google Play (donc Stripe).
- **macOS** : l'enregistrement s'arrête si l'app est fermée.

## Compilation

Les compilations de production de la CI **échouent volontairement** tant que la clé publique
n'est pas inscrite (`tool/check_release_config.py`). Le job « Compilation de contrôle » compile
une APK de test (mode test, non publiée) pour prouver que le code compile.
