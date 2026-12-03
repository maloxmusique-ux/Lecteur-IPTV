// Tests de la licence de la tele (node tv/test/license.test.js).
// Charge license.js tel quel, avec un faux stockage, une fausse horloge et un
// faux serveur. Les licences sont signees ici avec tweetnacl (memes regles que
// le serveur) ; un jeton signe par le vrai code serveur est aussi verifie.
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const root = path.join(__dirname, '..');
const naclSrc = fs.readFileSync(path.join(root, 'lib/nacl.min.js'), 'utf8');
const licSrc = fs.readFileSync(path.join(root, 'js/license.js'), 'utf8');

// tweetnacl pour signer dans le test.
const signerCtx = { self: {}, Uint8Array, Float64Array, Math, Object, Array, Error };
signerCtx.window = signerCtx;
vm.createContext(signerCtx);
vm.runInContext(naclSrc, signerCtx);
const nacl = signerCtx.nacl || signerCtx.self.nacl || signerCtx.window.nacl;
const b64url = (u8) => Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function keypair() {
  const kp = nacl.sign.keyPair.fromSeed(new Uint8Array(require('crypto').randomBytes(32)));
  return { kp, pub: b64url(kp.publicKey) };
}
function sign(k, payload) {
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  return body + '.' + b64url(nacl.sign.detached(new Uint8Array(Buffer.from(body)), k.kp.secretKey));
}

// Jeton signe par le vrai code serveur (supabase/functions/_shared/security.ts, cle de test).
const SERVER_TOKEN = 'eyJkIjoiMDI6QUI6Q0Q6RUY6MDE6MjMiLCJzIjoiYWN0aXZlIiwicCI6InllYXJseSIsImUiOiIyMDI3LTEyLTAxVDAwOjAwOjAwLjAwMFoiLCJ0IjoiMjAyNi0xMS0wOFQwMDowMDowMC4wMDBaIiwiciI6ZmFsc2UsImlhdCI6MTc2NDU0NzIwMDAwMCwiayI6ImI3ZDg4MzMwIn0.jA_E1BPvZ0KLlispOwTMkbP4Io0yGK7wcmHobPShMlV2FDpcRfjz-aaovEbJpXSQdJXCFSvD_v_h4Z3mr_bGDg';
const SERVER_PUB = 'ebVWLo_mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ';

const MAC = '02:AB:CD:EF:01:23';
const id = { mac: MAC, secret: 'x'.repeat(32) };
const DAY = 864e5;
let t = Date.parse('2026-12-03T12:00:00Z');
const clock = () => t;

function load(store, reply, cfg, withNacl = true) {
  const ctx = {
    console, TextEncoder, TextDecoder, Uint8Array, Float64Array, JSON, Math, Object, Array, String, Promise, Error,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [clock()])); } static now() { return clock(); } },
    Store: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; }, del: (k) => delete store[k] },
    Platform: { name: () => 'tizen' },
    fetch: async (url, opt) => reply(JSON.parse(opt.body)),
    crypto: { getRandomValues: (a) => require('crypto').randomFillSync(a) },
  };
  ctx.window = ctx; ctx.self = ctx;
  ctx.window.CANALIX_CONFIG = Object.assign({ licenseApi: 'https://x/license', trialDays: 7 }, cfg);
  vm.createContext(ctx);
  if (withNacl) { vm.runInContext(naclSrc, ctx); ctx.nacl = ctx.window.nacl || ctx.nacl; }
  vm.runInContext(licSrc + '\nwindow.License = License;', ctx);
  return ctx.License;
}
const ok = (j) => ({ ok: true, status: 200, json: async () => j });
const offline = () => { throw new Error('offline'); };
const payload = (o) => Object.assign({ d: MAC, s: 'active', p: 'yearly', e: new Date(t + 30 * DAY).toISOString(), t: new Date(t - 30 * DAY).toISOString(), r: false, iat: t, k: 'test' }, o || {});

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const key = keypair();
const cfg = { licensePubKeys: [key.pub] };

test('cle publique absente : aucun acces, aucun appel', async () => {
  let calls = 0;
  const L = load({ device: id }, () => { calls++; return ok({ status: 'active' }); }, { licensePubKeys: [] });
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
  assert.strictEqual(L.info().configError, true);
  assert.strictEqual(calls, 0);
});

test('tweetnacl absent : aucun acces', async () => {
  const L = load({ device: id }, offline, cfg, false);
  assert.strictEqual(L.canPlay(), false);
});

test('adresse du serveur vide : PAS de mode test implicite', async () => {
  const L = load({ device: id, first_run: t - 30 * DAY }, offline, { licenseApi: '', licensePubKeys: [key.pub] });
  assert.strictEqual(L.testMode, false);
  assert.strictEqual(L.canPlay(), false);
});

test('jeton signe par le vrai code serveur : accepte', async () => {
  const saved = t; t = 1764547200000 + DAY;
  const L = load({ device: id }, () => ok({ token: SERVER_TOKEN }), { licensePubKeys: [SERVER_PUB] });
  await L.refresh();
  assert.strictEqual(L.info().status, 'active');
  t = saved;
});

test('licence valide : active', async () => {
  const L = load({ device: id }, async () => ok({ token: sign(key, payload()) }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), true);
});

test('V3.2 tele suspendue : etat signe expire, message suspendu, aucun acces', async () => {
  const L = load({ device: id }, async () => ok({ token: sign(key, payload({ s: 'expired' })), suspended: true }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
  assert.strictEqual(L.info().suspended, true);
});

test('V3.2 champ « suspended » non signe ne donne jamais d\'acces ni n\'en retire', async () => {
  const L = load({ device: id }, async () => ok({ token: sign(key, payload()), suspended: true }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), true);
  assert.strictEqual(L.info().suspended, false);
});

test('reponse sans signature : refusee', async () => {
  const L = load({ device: id, first_run: t - 30 * DAY }, async () => ok({ status: 'active', plan: 'lifetime' }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
  assert.ok(/bad_signature/.test(L.error()));
});

test('autre cle : refusee', async () => {
  const other = keypair();
  const L = load({ device: id, first_run: t - 30 * DAY }, async () => ok({ token: sign(other, payload()) }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
});

test('autre appareil : refusee', async () => {
  const L = load({ device: id, first_run: t - 30 * DAY }, async () => ok({ token: sign(key, payload({ d: '02:00:00:00:00:99' })) }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
});

test('licence expiree : refusee', async () => {
  const L = load({ device: id }, async () => ok({ token: sign(key, payload({ e: new Date(t - DAY).toISOString() })) }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
});

test('revocation : l\'acces s\'arrete au rafraichissement', async () => {
  let revoked = false;
  const L = load({ device: id }, async () => ok({ token: sign(key, revoked ? payload({ s: 'expired', e: new Date(t - 1000).toISOString() }) : payload()) }), cfg);
  await L.refresh();
  assert.strictEqual(L.canPlay(), true);
  revoked = true; t += 1000;
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
});

test('rejeu d\'une licence plus ancienne : refuse', async () => {
  let old = false; const first = t;
  const L = load({ device: id }, async () => ok({ token: sign(key, old ? payload({ p: 'lifetime', e: null, iat: first - DAY }) : payload({ s: 'expired', e: new Date(first - 1000).toISOString(), iat: first })) }), cfg);
  await L.refresh();
  old = true;
  await L.refresh();
  assert.strictEqual(L.canPlay(), false);
});

test('cache modifie a la main : ignore', async () => {
  const st = { device: id, first_run: t - 30 * DAY, license: { status: 'active', plan: 'lifetime', expiresAt: null, autoRenew: true } };
  const L = load(st, offline, cfg);
  assert.strictEqual(L.canPlay(), false);
});

test('grace sans « r » signe : aucune', async () => {
  const st = { device: id, license_token: sign(key, payload({ e: new Date(t - DAY).toISOString(), r: false })), license: { plan: 'yearly', autoRenew: true } };
  assert.strictEqual(load(st, offline, cfg).canPlay(), false);
  const st2 = { device: id, license_token: sign(key, payload({ e: new Date(t - DAY).toISOString(), r: true })) };
  assert.strictEqual(load(st2, offline, cfg).canPlay(), true);
});

test('vieille licence en cache (8 jours) : demande Internet, malgre license_verified', async () => {
  const st = { device: id, license_token: sign(key, payload({ e: new Date(t + 300 * DAY).toISOString(), iat: t - 8 * DAY })), license_verified: t + 100 * DAY };
  const L = load(st, offline, cfg);
  assert.strictEqual(L.canPlay(), false);
  assert.strictEqual(L.info().needsOnline, true);
});

test('heure reculee : demande Internet', async () => {
  const st = { device: id, license_token: sign(key, payload({ e: new Date(t + 300 * DAY).toISOString() })), license_clock: t + 10 * DAY };
  assert.strictEqual(load(st, offline, cfg).info().needsOnline, true);
});

test('rotation : deux cles acceptees', async () => {
  const next = keypair();
  const L = load({ device: id }, async () => ok({ token: sign(next, payload()) }), { licensePubKeys: [key.pub, next.pub] });
  await L.refresh();
  assert.strictEqual(L.canPlay(), true);
});

test('jamais verifie, hors ligne : essai local 7 jours puis bloque', async () => {
  const st = { device: id };
  assert.strictEqual(load(st, offline, cfg).canPlay(), true);
  t += 8 * DAY;
  assert.strictEqual(load(st, offline, cfg).canPlay(), false);
});

test('identifiant jamais une adresse materielle (bit « local » a 1)', async () => {
  const L = load({}, offline, cfg);
  assert.strictEqual(parseInt(L.mac().slice(0, 2), 16) & 2, 2);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); } catch (e) { console.error('ECHEC : ' + name); throw e; }
  }
  console.log('licence tele : ' + tests.length + ' tests reussis');
})().catch((e) => { console.error(e); process.exit(1); });
