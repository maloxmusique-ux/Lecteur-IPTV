/// Cles publiques Ed25519 (base64url) qui verifient les licences signees par
/// le serveur. PUBLIQUES : elles peuvent etre dans le code sans risque.
///
/// * Generees sur le Mac par tool/generate_license_keys.sh (la cle privee
///   va seulement dans le secret Supabase LICENSE_ED25519_PRIVATE_KEY).
/// * Doivent etre identiques a licensePubKeys dans tv/js/config.js
///   (verifie par tool/check_release_config.py).
/// * Rotation : ajouter la nouvelle cle ici, publier l'app, attendre que les
///   appareils soient a jour, changer la cle du serveur, puis retirer
///   l'ancienne a la version suivante.
///
/// Liste vide = version de production impossible : la compilation de la CI
/// echoue et l'app refuse tout acces (jamais de licence non verifiee).
const licensePublicKeys = <String>['F8kkomA5r3b1N314sJmdtoN39C_VP9Vic4V6Tqva0Uc'];
