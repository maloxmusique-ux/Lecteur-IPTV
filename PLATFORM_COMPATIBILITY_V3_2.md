# Compatibilité par plateforme V3.2

Légende :
- **A** : testée automatiquement (logique) ;
- **B** : testée sur une vraie base PostgreSQL ;
- **C** : compilée sans essai sur appareil ;
- **S** : simulée (jsdom, pas une vraie télé) ;
- **R** : testée sur appareil réel ;
- **N** : non prise en charge.

**Aucun essai réel pour la V3.2.** Dernier essai réel connu : ouverture de la V2 sur un iPhone 15 Pro
(2 décembre 2026).

| Fonction | iPhone / iPad | Android | Android TV / Fire Stick | Mac | Windows | Samsung | LG |
|---|---|---|---|---|---|---|---|
| Licence signée obligatoire | A | A | A | A | A | A | A |
| Mode test impossible en production | A (release) | A | A | A | A | A (contrôle de compilation) | A |
| Identité dans le stockage sécurisé | A / C (Trousseau) | A / C (Keystore) | A / C | A / C | A / C (DPAPI) | N (stockage local) | N |
| Copie d'identité détectée par le serveur | compte seulement | compte seulement | compte seulement | compte seulement | compte seulement | B (suspension) | B (suspension) |
| Coffre des identifiants IPTV (sans fichier de clé) | A / C | A / C | A / C | A / C | A / C | N (pas de coffre) | N |
| Avertissement si la protection manque | A / C | A / C | A / C | A / C | A / C | N | N |
| Enregistreur maison (serveur, blocage par adresse) | N (iOS coupe l'arrière-plan) | A | A | A | A | N | N |
| Enregistreur maison (client, messages d'erreur) | A / C | A / C | A / C | A / C | A / C | C | C |
| Diagnostic des saccades (décodeur, affichage, cadence) | A / C | A / C | A / C | A / C | A / C | N (simplifié) | N (simplifié) |
| Lecture réelle, codecs | C | C | C | C | C | C | C |
| Paiement Stripe | N | C | C | C | C | C | C |
| Achats boutique vérifiés par le serveur | A / C | A / C | C | C | N | N | N |
| Langues | 4 | 4 | 4 | 4 | 4 | 2 (fr, en) | 2 |

Notes :
- Android TV et Fire Stick utilisent l'app Android (même code).
- Fire Stick n'a pas Google Play : paiement Stripe seulement.
- iPad utilise l'app iPhone.
- Les compilations de production de toutes les plateformes sont refusées tant que la clé
  publique manque (voulu). La CI compile un APK de contrôle en mode test (debug, jamais publié).
- Les fonctions du diagnostic dépendent de ce que libmpv expose sur chaque système ;
  `deinterlace-active` et `vo-delayed-frame-count` peuvent manquer sur d'anciennes versions
  (le constat n'est alors simplement pas affiché).
