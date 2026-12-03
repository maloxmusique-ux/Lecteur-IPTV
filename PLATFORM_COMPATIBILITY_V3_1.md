# Compatibilité par plateforme V3.1

Légende : **A** testée automatiquement (logique), **C** compilée sans essai sur appareil,
**S** simulée (jsdom, pas une vraie télé), **R** testée sur appareil réel, **P** partielle, **N** non prise en charge.

Aucun essai réel pour la V3.1. Dernier essai réel connu : ouverture de la V2 sur un iPhone 15 Pro
(2 décembre 2026).

| Fonction | iPhone / iPad | Android | Android TV / Fire Stick | Mac | Windows | Samsung | LG |
|---|---|---|---|---|---|---|---|
| Licence signée obligatoire | A | A | A | A | A | A | A |
| Identité dans le stockage sécurisé | A / C (Trousseau) | A / C (Keystore) | A / C | A / C (Trousseau) | A / C (DPAPI) | N (stockage local) | N (stockage local) |
| Indice d'installation (essai) | N (Trousseau suffit) | C (ANDROID_ID) | C | C (UUID matériel) | C (MachineGuid) | N | N |
| Recherche globale | A / C | A / C | A / C | A / C | A / C | S | S |
| Pays favoris | A / C | A / C | A / C | A / C | A / C | S | S |
| Diagnostic et cause probable | A / C | A / C | A / C | A / C | A / C | S (simplifié) | S (simplifié) |
| Arrêt intelligent des tentatives | A | A | A | A | A | A (logique) / S | A / S |
| Enregistreur maison (jetons, réseau local) | A | A | A | A | A | C (client) | C (client) |
| Lecture réelle, codecs | C | C | C | C | C | C | C |
| Paiement Stripe | N | C | C | C | C | C | C |
| Achats boutique vérifiés par le serveur | A (serveur) / C | A (serveur) / C | P | C | N | N | N |

Notes :
- « Compilation de contrôle » de la CI (APK en mode test, non publiée) : prouve que le code Android,
  y compris le nouveau canal `streamflow/device`, compile.
- Les compilations de production de toutes les plateformes sont refusées tant que la clé publique
  manque (voulu).
- Télé : diagnostic simplifié (état du lecteur, dernière erreur, test du serveur quand rien ne joue).
  Pas de statistiques d'images perdues : AVPlay et la balise vidéo ne les exposent pas de façon fiable.
