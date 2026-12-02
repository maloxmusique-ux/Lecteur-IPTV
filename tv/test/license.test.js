// Test de la licence de la tele (node tv/test/license.test.js).
// Charge license.js comme sur la tele, avec un faux stockage et un faux serveur.
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const TOKEN = 'eyJkIjoiMDI6QUI6Q0Q6RUY6MDE6MjMiLCJzIjoiYWN0aXZlIiwicCI6InllYXJseSIsImUiOiIyMDI3LTEyLTAxVDAwOjAwOjAwLjAwMFoiLCJ0IjoiMjAyNi0xMS0wOFQwMDowMDowMC4wMDBaIiwiaWF0IjoxNzY0NTQ3MjAwMDAwfQ.FKuFvtZWMWSAXWMdInJybAMxTSXO9siSr9TeDCSuLUtTwYpa5HuvGG6F1y4L-cdAnQHKazowSUO7WvcWke-hCQ';
const PUB = '9iHcMg6dCDjUQYFjU5ZVFOwthHi7v-O0chDqSpbtgqw';
const root = path.join(__dirname, '..');

function load(store, reply, now) {
  const ctx = {
    console, TextEncoder, TextDecoder, Uint8Array, Float64Array, JSON, Math, Object, Array, String, Promise, Error,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } },
    Store: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; }, del: (k) => delete store[k] },
    Platform: { name: () => 'tizen' },
    fetch: async () => reply(),
    crypto: { getRandomValues: (a) => require('crypto').randomFillSync(a) },
  };
  ctx.window = ctx; ctx.self = ctx;
  ctx.window.CANALIX_CONFIG = { licenseApi: 'https://x/license', licensePubKey: PUB, trialDays: 7 };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'lib/nacl.min.js'), 'utf8'), ctx);
  ctx.nacl = ctx.window.nacl || ctx.nacl;
  vm.runInContext(fs.readFileSync(path.join(root, 'js/license.js'), 'utf8') + '\nwindow.License = License;', ctx);
  return ctx.License;
}
const ok = (j) => ({ ok: true, status: 200, json: async () => j });
const T0 = Date.parse('2026-12-02T00:00:00Z');
let t = T0; const clock = () => t;
const id = { mac: '02:AB:CD:EF:01:23', secret: 'x'.repeat(32) };

(async () => {
  // 1. Jamais verifie, hors ligne : essai local de 7 jours, puis bloque.
  let st = { device: id };
  let L = load(st, () => { throw new Error('offline'); }, clock);
  assert.strictEqual(L.canPlay(), true);
  t = T0 + 8 * 864e5;
  assert.strictEqual(L.canPlay(), false, 'essai local plafonne');

  // 2. Licence signee valide : active.
  t = T0; st = { device: id };
  L = load(st, () => ok({ status: 'active', plan: 'yearly', token: TOKEN, autoRenew: true, source: 'stripe' }), clock);
  let i = await L.refresh();
  assert.strictEqual(i.status, 'active'); assert.strictEqual(L.canPlay(), true);

  // 3. Reponse falsifiee (sans signature valide) : ignoree.
  st = { device: id };
  L = load(st, () => ok({ status: 'active', plan: 'lifetime', token: TOKEN.replace('YWN0aXZl', 'ZXhwaXJl') }), clock);
  t = T0 + 8 * 864e5;
  i = await L.refresh();
  assert.strictEqual(L.canPlay(), false, 'reponse non signee refusee');

  // 4. Cache modifie a la main : sans licence signee correspondante, rien.
  st = { device: id, first_run: T0, license: { status: 'active', plan: 'lifetime', expiresAt: null } };
  t = T0 + 30 * 864e5;
  L = load(st, () => { throw new Error('offline'); }, clock);
  assert.strictEqual(L.canPlay(), false, 'cache modifie ignore');

  // 5. Hors ligne plus de 7 jours apres la derniere verification : demande Internet.
  t = T0; st = { device: id };
  L = load(st, () => ok({ status: 'active', plan: 'yearly', token: TOKEN }), clock);
  await L.refresh();
  t = T0 + 6 * 864e5; L = load(st, () => { throw new Error('offline'); }, clock);
  assert.strictEqual(L.canPlay(), true);
  t = T0 + 8 * 864e5; L = load(st, () => { throw new Error('offline'); }, clock);
  assert.strictEqual(L.canPlay(), false); assert.strictEqual(L.info().needsOnline, true);

  // 6. Heure reculee : demande Internet.
  t = T0 - 10 * 864e5; L = load(st, () => { throw new Error('offline'); }, clock);
  assert.strictEqual(L.info().needsOnline, true, 'heure reculee detectee');

  // 7. Identifiant jamais une vraie adresse materielle (bit « local » a 1).
  const L2 = load({}, () => { throw new Error('offline'); }, clock);
  assert.strictEqual(parseInt(L2.mac().slice(0, 2), 16) & 2, 2);
  console.log('licence tele : 7 tests reussis');
})().catch((e) => { console.error(e); process.exit(1); });
