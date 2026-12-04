// Serveur de licences (meme serveur que l'app mobile et ordinateur).
// testMode: true seulement pour essayer sans serveur (paiements simules).
window.CANALIX_CONFIG = {
  licenseApi: 'https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license',
  licenseKey: 'sb_publishable_UranNxbB2tu9056H1dpACg_EQ33pwju',
  testMode: false,
  // Cles publiques Ed25519 des licences signees (identiques a
  // lib/config/license_keys.dart). Vide = la tele refuse tout acces.
  licensePubKeys: ['F8kkomA5r3b1N314sJmdtoN39C_VP9Vic4V6Tqva0Uc'],
  pages: 'https://maloxmusique-ux.github.io/Lecteur-IPTV',
  trialDays: 7,
};
