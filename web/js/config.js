// Canalix sur le web : meme serveur de licences que les autres versions.
// L'acces au site se fait uniquement avec un code (aucun paiement ici).
window.CANALIX_CONFIG = {
  licenseApi: 'https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license',
  licenseKey: 'sb_publishable_UranNxbB2tu9056H1dpACg_EQ33pwju',
  testMode: false,
  // Cles publiques Ed25519 des licences signees (identiques a l'app).
  licensePubKeys: ['F8kkomA5r3b1N314sJmdtoN39C_VP9Vic4V6Tqva0Uc'],
  trialDays: 0,
};
