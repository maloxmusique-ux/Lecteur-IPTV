// Licence par tele : meme serveur que les autres versions de Canalix.
var License = (function () {
  var cfg = window.CANALIX_CONFIG || {};
  var testMode = !cfg.licenseApi;
  var DAY = 864e5, OFFLINE_DAYS = 7;
  // Licence signee par le serveur (Ed25519, verifiee avec tweetnacl) : seule
  // la partie signee fait foi. Sans cle publique configuree, pas de verification.
  var signed = !testMode && !!cfg.licensePubKey && !!window.nacl;
  var info = Store.get('license', null);
  // Horloge protegee : on ne revient jamais avant la plus grande heure vue.
  var clockFloor = Store.get('license_clock', 0);
  function now() {
    var n = Date.now();
    if (n > clockFloor) { clockFloor = n; Store.set('license_clock', n); }
    return clockFloor;
  }
  function rolledBack() { return Date.now() < clockFloor - 3600e3; }

  function b64urlBytes(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  /** Contenu de la licence signee si elle est valide pour cette tele. */
  function verifyToken(token) {
    try {
      var parts = String(token || '').split('.');
      if (parts.length !== 2) return null;
      var ok = nacl.sign.detached.verify(
        new TextEncoder().encode(parts[0]), b64urlBytes(parts[1]), b64urlBytes(cfg.licensePubKey));
      if (!ok) return null;
      var p = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
      return p.d === identity().mac ? p : null;
    } catch (e) { return null; }
  }
  /** Reponse du serveur -> etat, a partir de la partie signee. */
  function fromServer(j) {
    if (j.serverTime && Date.parse(j.serverTime) > clockFloor) { clockFloor = Date.parse(j.serverTime); Store.set('license_clock', clockFloor); }
    if (!signed) return j;
    var p = verifyToken(j.token);
    if (!p) throw new Error('bad_signature');
    if (p.iat > clockFloor) { clockFloor = p.iat; Store.set('license_clock', clockFloor); }
    Store.set('license_token', j.token);
    Store.set('license_verified', now());
    return {
      status: p.s, trialEndsAt: p.t, plan: p.p, expiresAt: p.e,
      autoRenew: p.p === j.plan ? !!j.autoRenew : false, source: p.p === j.plan ? j.source : '',
    };
  }
  // Premier lancement : debut de l'essai local (si le serveur ne repond jamais).
  if (!Store.get('first_run', 0)) Store.set('first_run', now());

  // Au demarrage : l'etat garde ne vaut que s'il correspond a la licence signee.
  if (signed) {
    var saved = verifyToken(Store.get('license_token', null));
    info = saved ? {
      status: saved.s, trialEndsAt: saved.t, plan: saved.p, expiresAt: saved.e,
      autoRenew: !!(info && info.plan === saved.p && info.autoRenew), source: info && info.plan === saved.p ? info.source : '',
    } : null;
  }

  /** Etat local quand le serveur ne repond pas (jamais « tout permis »). */
  function offline() {
    var t = now();
    if (!info) {
      // Jamais verifie : essai local compte depuis le premier lancement.
      var first = Store.get('first_run', 0) || t;
      info = { status: 'trial', trialEndsAt: new Date(first + (cfg.trialDays || 7) * DAY).toISOString() };
    }
    var i = Object.assign({}, info);
    if (signed) {
      var v = Store.get('license_verified', 0);
      if (Store.get('license_token', null) && (t - v > OFFLINE_DAYS * DAY || rolledBack())) {
        i.status = 'expired'; i.needsOnline = true; return i;
      }
    }
    if (i.status === 'trial' && new Date(i.trialEndsAt).getTime() < t) i.status = 'expired';
    var grace = i.autoRenew ? 3 * DAY : 0;
    if (i.status === 'active' && i.expiresAt && new Date(i.expiresAt).getTime() + grace < t) i.status = 'expired';
    return i;
  }

  function rand(n) {
    var a = new Uint8Array(n);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return a;
  }
  function hex(b) { return ('0' + b.toString(16)).slice(-2).toUpperCase(); }

  /** Identifiant de l'appareil : genere une fois au hasard (format type MAC,
   *  jamais l'adresse materielle de la tele, qui serait une donnee personnelle). */
  function identity() {
    var id = Store.get('device', null);
    if (id && id.mac && id.secret) return id;
    var b = rand(6);
    b[0] = (b[0] & 0xfc) | 0x02; // adresse "locale", jamais celle d'un materiel
    var mac = Array.prototype.map.call(b, hex).join(':');
    var secret = btoa(String.fromCharCode.apply(null, rand(24))).replace(/[+/=]/g, 'x');
    id = { mac: mac, secret: secret };
    Store.set('device', id);
    return id;
  }

  function call(action, extra) {
    if (testMode) return new Promise(function (ok) { ok(testCall(action, extra || {})); });
    var id = identity();
    var body = Object.assign({ action: action, device: id.mac, secret: id.secret, platform: Platform.name() }, extra || {});
    var headers = { 'Content-Type': 'application/json' };
    if (cfg.licenseKey) { headers.Authorization = 'Bearer ' + cfg.licenseKey; headers.apikey = cfg.licenseKey; }
    return fetch(cfg.licenseApi, { method: 'POST', headers: headers, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; }); });
  }

  // Mode test (sans serveur) : essai local et paiements simules.
  function testCall(action, extra) {
    var s = Store.get('license_test', null);
    var now = Date.now(), day = 864e5;
    if (!s) s = { trialEndsAt: new Date(now + (cfg.trialDays || 7) * day).toISOString() };
    if (action === 'pay') {
      var months = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12, lifetime: 0 }[extra.plan];
      var d = new Date(); d.setMonth(d.getMonth() + months);
      s.plan = extra.plan; s.expiresAt = months ? d.toISOString() : null; s.autoRenew = months > 0;
    } else if (action === 'cancel') { s.autoRenew = false; }
    else if (action === 'resume') { if (s.plan) s.autoRenew = true; }
    else if (action === 'redeem') {
      var code = String(extra.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      var m = { TEST1M: 1, TEST12M: 12, TESTVIE: 0 }[code];
      if (m === undefined) throw new Error('invalid_code');
      var e = new Date(); e.setMonth(e.getMonth() + m);
      s.plan = m === 0 ? 'lifetime' : (m === 1 ? 'monthly' : 'yearly'); s.expiresAt = m ? e.toISOString() : null; s.autoRenew = false; s.source = 'gift';
    } else if (action === 'checkout') {
      return { url: 'test://' + extra.plan };
    }
    Store.set('license_test', s);
    var active = s.plan && (!s.expiresAt || new Date(s.expiresAt) > new Date());
    return {
      status: active ? 'active' : (new Date(s.trialEndsAt) > new Date() && !s.plan ? 'trial' : 'expired'),
      trialEndsAt: s.trialEndsAt, plan: s.plan || null, expiresAt: s.expiresAt || null,
      autoRenew: !!s.autoRenew, source: s.source || 'test',
    };
  }

  function set(j) { info = fromServer(j); Store.set('license', info); return info; }

  return {
    testMode: testMode,
    mac: function () { return identity().mac; },
    info: function () { return offline(); },
    canPlay: function () { return offline().status !== 'expired'; },
    trialDaysLeft: function () {
      return Math.max(0, Math.ceil((new Date(offline().trialEndsAt) - now()) / DAY));
    },
    refresh: function () {
      // Hors ligne ou reponse non signee : dernier etat verifie, recalcule.
      return call('status').then(set).catch(function () { return offline(); });
    },
    checkout: function (plan) { return call('checkout', { plan: plan }); },
    testPay: function (plan) { return Promise.resolve(set(testCall('pay', { plan: plan }))); },
    cancel: function () { return call('cancel').then(set); },
    resume: function () { return call('resume').then(set); },
    redeem: function (code) { return call('redeem', { code: code }).then(set); },
  };
})();
