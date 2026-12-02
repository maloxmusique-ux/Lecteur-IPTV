// Serveur de licences (meme serveur que l'app mobile et ordinateur).
// Vider licenseApi pour le mode test (essai et paiements simules).
window.CANALIX_CONFIG = {
  licenseApi: 'https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license',
  licenseKey: 'sb_publishable_UranNxbB2tu9056H1dpACg_EQ33pwju',
  // Cle publique des licences signees (GET .../license?pubkey apres deploiement).
  licensePubKey: '',
  pages: 'https://maloxmusique-ux.github.io/Lecteur-IPTV',
  trialDays: 7,
};
