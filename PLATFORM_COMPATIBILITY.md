# Compatibilité par plateforme

> Document de la V2, remplacé par la V3 (voir AUDIT_V3.md et les fichiers *_V3.md). Certaines affirmations ci-dessous étaient fausses tant que la clé publique manquait.


« Compilé » = la CI produit le fichier. « Vérifié sur appareil » = quelqu'un l'a essayé sur
un vrai appareil. Pendant la V2, rien n'a été vérifié sur appareil.

| Fonction | iPhone / iPad | Android / Android TV | Mac | Windows | Samsung (Tizen) | LG (webOS) |
|---|---|---|---|---|---|---|
| Compilation CI | Mac et iPhone (macOS) | APK + AAB | Oui | Installateur + zip | Zip à signer | IPK |
| Paiement | App Store | Google Play (boutique) ou Stripe (APK) | Mac App Store ou Stripe | Stripe | Stripe (code QR) | Stripe (code QR) |
| Licence signée vérifiée | Oui (après clé publique) | Oui | Oui | Oui | Oui (tweetnacl) | Oui (tweetnacl) |
| Hors ligne 7 jours | Oui | Oui | Oui | Oui | Oui | Oui |
| Lecteur | libmpv (media_kit) | libmpv | libmpv | libmpv | lecteur de la télé + hls.js | lecteur de la télé + hls.js |
| Diagnostic du flux | Oui | Oui | Oui | Oui | Non | Non |
| Recherche globale, pays favoris | Oui | Oui | Oui | Oui | Non | Non |
| Enregistrement app fermée | Non (iOS l'interdit) | Oui (service en arrière-plan) | Non (app ouverte) | Oui (tâche planifiée) | Par enregistreur maison | Par enregistreur maison |
| Enregistreur maison (serveur sur le réseau) | Client | Serveur et client | Serveur et client | Serveur et client | Client | Client |
| Mini-lecteur (PiP) | Oui | Oui | Fenêtre mini-lecture | Non | Non | Non |
| Multi-écran | Selon connexions du compte | Idem | Idem | Idem | Non | Non |
| Contrôle parental | Oui | Oui | Oui | Oui | Partiel | Partiel |
| DRM (Widevine, FairPlay) | Non lu, signalé | Non lu, signalé | Non lu, signalé | Non lu, signalé | Non lu | Non lu |

## Codecs

libmpv lit H.264, HEVC (H.265), MPEG-2, AV1 (selon l'appareil), AAC, AC-3, E-AC-3, MP3, Opus.
Décodage matériel « auto-safe » par défaut, désactivable dans Réglages > Lecture. Le
désentrelacement est automatique (utile pour le sport en 1080i).

Limites connues des builds libmpv livrées :
- iOS : pas de filtre audio `volume` (seulement `equalizer` et `aresample`). L'app s'adapte.
- Les filtres audio refusés sont retirés automatiquement pour garder le son.

## Versions minimales

| Plateforme | Minimum |
|---|---|
| Android | 5.0 (API 21) |
| iOS | Celui de Flutter 3.47 (iOS 13 ou plus selon le projet Xcode) |
| macOS | Celui du projet Xcode |
| Windows | 10 ou plus (64 bits) |
| Samsung | Tizen 4.0 ou plus (téles 2018 et plus), à confirmer sur appareil |
| LG | webOS 4 ou plus, à confirmer sur appareil |
