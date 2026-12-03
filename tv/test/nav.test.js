// Navigation de l'app tele a la telecommande, simulee dans jsdom
// (node tv/test/nav.test.js apres « npm install » dans tv/test).
// Ce n'est PAS un test sur une vraie tele : jsdom n'a ni lecteur video ni
// mise en page ; les positions des elements sont simulees (ordre du document).
const fs = require('fs'), path = require('path'), assert = require('assert');
const { JSDOM } = require('jsdom');
const D = require('../js/diag.js');

const root = path.join(__dirname, '..');
const M3U = ['#EXTM3U',
  '#EXTINF:-1 group-title="US | News",CNN', 'http://ex.com/live/jean/secret/1.ts',
  '#EXTINF:-1 group-title="FR | Sport",RMC Sport', 'http://ex.com/live/jean/secret/2.ts',
  '#EXTINF:-1 group-title="CA | Québec",TVA Sports', 'http://ex.com/live/jean/secret/3.ts',
  '#EXTINF:-1 group-title="CA | Québec",Télé-Québec', 'http://ex.com/live/jean/secret/4.ts',
].join('\n');

const tests = [];
const test = (n, f) => tests.push([n, f]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------ Logique (sans ecran)
test('politique de reconnexion identique a l\'app', () => {
  assert.strictEqual(D.retryDelay('drm', 0, true), -1);
  assert.ok(D.retryDelay('http403', 4, true) > 0);
  assert.strictEqual(D.retryDelay('http403', 5, true), -1);
  assert.strictEqual(D.retryDelay('network', 500, true), 15000);
  assert.strictEqual(D.retryDelay('network', 4, false), -1);
});

test('classement des erreurs (HTTP, AVPlay, hls.js, video)', () => {
  assert.strictEqual(D.classify({ http: 403 }), 'http403');
  assert.strictEqual(D.classify({ http: 404 }), 'http404');
  assert.strictEqual(D.classify({ http: 502 }), 'http5xx');
  assert.strictEqual(D.classify({ av: 'PLAYER_ERROR_CONNECTION_FAILED' }), 'network');
  assert.strictEqual(D.classify({ av: 'PLAYER_ERROR_NOT_SUPPORTED_FORMAT' }), 'codec');
  assert.strictEqual(D.classify({ text: 'keySystemNoKeys' }), 'drm');
  assert.strictEqual(D.classify({ media: 2 }), 'network');
  assert.strictEqual(D.verdict('http403'), 'provider');
});

test('masquage des identifiants', () => {
  const s = D.redact('http://ex.com:80/live/jean/secret/12.ts http://ex.com/jean/secret/12 http://a/get.php?username=jean&password=secret http://h:8765/files/x.ts?t=abc');
  assert.ok(!/jean|secret|abc/.test(s), s);
});

test('pays et recherche', () => {
  assert.strictEqual(D.countryOf('FR | Sport'), 'FR');
  assert.strictEqual(D.countryOf('[UK] News'), 'UK');
  assert.strictEqual(D.countryOf('VOD | Action'), null);
  assert.deepStrictEqual(D.sortGroups(['US | A', 'CA | B', 'FR | C', 'CA | D'], ['CA']), ['CA | B', 'CA | D', 'US | A', 'FR | C']);
  const cat = { live: [{ name: 'Télé-Québec' }, { name: 'TVA Sports' }], movie: [{ name: 'Le Match' }] };
  assert.strictEqual(D.search(cat, 'quebec tele').length, 1);
  assert.strictEqual(D.search(cat, 'match')[0].section, 'movie');
  assert.strictEqual(D.search(cat, 'a').length, 0);
});

// ------------------------------------------------ Application complete
async function boot() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://canalix.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  // Positions simulees : ordre du document, une rangee par element.
  let order = 0;
  const pos = new WeakMap();
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    if (!pos.has(this)) pos.set(this, order++);
    const y = pos.get(this) * 10;
    return { left: 0, top: y, width: 100, height: 8, right: 100, bottom: y + 8 };
  };
  Object.defineProperty(w.HTMLElement.prototype, 'offsetParent', { get() { return this.parentNode; } });
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  w.HTMLMediaElement.prototype.pause = function () {};
  w.HTMLMediaElement.prototype.load = function () {};
  w.HTMLMediaElement.prototype.canPlayType = function () { return 'maybe'; };
  w.fetch = async () => ({ ok: true, status: 200, text: async () => M3U, json: async () => ({}) });
  w.localStorage.setItem('canalix.legal', 'true');
  const run = (f) => w.eval(fs.readFileSync(path.join(root, f), 'utf8'));
  run('js/config.js');
  w.CANALIX_CONFIG.testMode = true; // essai et paiements simules : ce test porte sur la navigation
  for (const f of ['lib/qrcode.js', 'lib/nacl.min.js', 'js/i18n.js', 'js/store.js']) run(f);
  w.Store.set('legal', true);
  w.Store.set('source', { kind: 'm3u', url: 'http://ex.com/get.php?username=jean&password=secret' });
  for (const f of ['js/api.js', 'js/license.js', 'js/home.js', 'js/diag.js', 'js/player.js', 'js/nav.js', 'js/app.js']) run(f);
  await wait(300);
  const key = (code) => w.document.dispatchEvent(new w.KeyboardEvent('keydown', { keyCode: code, bubbles: true }));
  return { w, key, app: w.__canalix, $: (id) => w.document.getElementById(id) };
}

const K = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 10009 };

test('accueil : fleches et OK pour aller dans « Rechercher »', async () => {
  const { key, app, $ } = await boot();
  assert.strictEqual(app.S.screen, 'home');
  assert.strictEqual(app.S.items.length, 4);
  key(K.UP); // de la 1re chaine vers les onglets
  assert.strictEqual(app.S.zone, 'tabs');
  key(K.RIGHT); key(K.RIGHT);
  assert.strictEqual(app.S.tabFocus, 'search');
  key(K.OK);
  assert.strictEqual(app.S.screen, 'search');
  assert.ok(!$('search').classList.contains('hidden'));
});

test('recherche : saisir, bas, OK => la chaine joue sur l\'accueil', async () => {
  const { w, key, app, $ } = await boot();
  app.openSearch();
  await wait(10);
  const input = $('search-input');
  input.focus();
  input.value = 'tele quebec';
  input.dispatchEvent(new w.Event('input'));
  await wait(300);
  assert.match($('search-info').textContent, /1/);
  key(K.DOWN); // sort du champ, va sur le 1er resultat
  key(K.OK);
  assert.strictEqual(app.S.screen, 'home');
  assert.strictEqual(app.S.playing && app.S.playing.name, 'Télé-Québec');
  assert.strictEqual(app.S.items[app.S.item].name, 'Télé-Québec');
});

test('recherche : Retour revient a l\'accueil', async () => {
  const { key, app } = await boot();
  app.openSearch();
  await wait(10);
  key(K.BACK);
  assert.strictEqual(app.S.screen, 'home');
});

test('pays favoris : OK ajoute, categories en haut ; OK retire ; Retour => reglages', async () => {
  const { key, app, $, w } = await boot();
  app.openCountries();
  await wait(10);
  const items = $('countries-list').querySelectorAll('.item');
  assert.ok(items.length >= 2);
  // Descendre jusqu'a « US » puis OK.
  let guard = 0;
  while (!w.document.querySelector('#countries-list .item.focused[data-k="US"]') && guard++ < 10) key(K.DOWN);
  key(K.OK);
  assert.strictEqual(JSON.stringify(w.Store.get('favCountries', [])), '["US"]');
  assert.strictEqual(app.groupsList()[0], 'US | News');
  // Le focus reste sur le pays choisi : OK le retire.
  key(K.OK);
  assert.strictEqual(JSON.stringify(w.Store.get('favCountries', [])), '[]');
  key(K.BACK);
  assert.strictEqual(app.S.screen, 'settings');
});

test('diagnostic : aucun identifiant affiche, Retour => reglages', async () => {
  const { key, app, $ } = await boot();
  app.homeKey(K.OK); // apercu de la 1re chaine
  app.openDiag();
  const text = $('diag-body').textContent;
  assert.ok(/CNN/.test(text));
  assert.ok(!/jean|secret/.test(text), text);
  key(K.BACK);
  assert.strictEqual(app.S.screen, 'settings');
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); } catch (e) { console.error('ECHEC : ' + name); throw e; }
  }
  console.log('navigation tele : ' + tests.length + ' tests reussis (simulation jsdom, pas une vraie tele)');
  process.exit(0); // les minuteries de l'app (horloge, licence) restent actives
})().catch((e) => { console.error(e); process.exit(1); });
