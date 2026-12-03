// Diagnostic, recherche et pays favoris pour la tele (memes regles que l'app).
// Aucun identifiant IPTV dans ce qui est affiche ; DRM signalee, jamais contournee.
var TvDiag = (function () {
  // ------------------------------------------------------- Masquage
  function redact(s) {
    return String(s || '')
      .replace(/(https?:\/\/)[^\/@\s]+@/gi, '$1***@')
      .replace(/\/(live|movie|series|timeshift)\/[^\/]+\/[^\/]+\//gi, '/$1/***/***/')
      .replace(/([?&](?:username|user|password|pass|pwd|token|auth|key|signature|sig|t|k)=)[^&#\s]*/gi, '$1***')
      .replace(/(https?:\/\/[^\/\s]+)\/([^\/\s]+)\/([^\/\s]+)\/(\d+)(\.\w+)?(?=$|[?#\s])/gi, '$1/***/***/$4$5');
  }

  // -------------------------------------------- Classement des erreurs
  // info : { http: code HTTP, av: type d'erreur AVPlay, media: code MediaError, text: texte }
  function classify(info) {
    info = info || {};
    var h = Number(info.http || 0);
    var s = String((info.av || '') + ' ' + (info.text || '')).toLowerCase();
    if (h === 401 || h === 403) return 'http403';
    if (h === 404 || h === 410) return 'http404';
    if (h >= 500) return 'http5xx';
    if (/drm|widevine|playready|keysystem|key_system|emeerror|encrypted/.test(s)) return 'drm';
    if (/not_supported|unsupported|codec|decode/.test(s) || info.media === 3 || info.media === 4) return 'codec';
    if (/timeout|timed out/.test(s)) return 'timeout';
    if (/connection|network|invalid_uri|manifestload|levelload|fragload/.test(s) || info.media === 2) return 'network';
    return 'unknown';
  }

  /** Delai avant le prochain essai (ms) ou -1 pour arreter. Meme politique
   *  que l'app : DRM jamais, 403/404 cinq fois, direct illimite, film 4. */
  function retryDelay(kind, retries, live) {
    if (kind === 'drm') return -1;
    if ((kind === 'http403' || kind === 'http404') && retries >= 5) return -1;
    if (!live && retries >= 4) return -1;
    var n = retries + 1;
    return (n >= 4 ? 15 : Math.pow(2, n)) * 1000;
  }

  /** Famille du probleme pour l'utilisateur. */
  function verdict(kind) {
    return {
      http403: 'provider', http404: 'provider', http5xx: 'provider',
      network: 'network', timeout: 'network', drm: 'drm', codec: 'codec',
    }[kind] || 'unknown';
  }

  /** Test direct du flux (seulement quand rien ne joue : une seule connexion). */
  function probe(url, done) {
    var x = new XMLHttpRequest(), t0 = Date.now();
    try {
      x.open('GET', url, true);
      x.responseType = 'arraybuffer';
      x.timeout = 10000;
      try { x.setRequestHeader('Range', 'bytes=0-65535'); } catch (e) {}
    } catch (e) { return done({ kind: 'network', detail: redact(String(e)) }); }
    x.onload = function () {
      var r = { status: x.status, ms: Date.now() - t0 };
      if (x.status >= 400) { r.kind = classify({ http: x.status }); return done(r); }
      var b = new Uint8Array(x.response || new ArrayBuffer(0));
      var head = '';
      for (var i = 0; i < Math.min(b.length, 2048); i++) head += String.fromCharCode(b[i]);
      if (head.indexOf('#EXTM3U') === 0) {
        r.type = 'hls';
        if (/method=sample-aes|com\.apple\.streamingkeydelivery|com\.widevine|playready|#ext-x-session-key/i.test(head)) r.kind = 'drm';
      } else if (b.length >= 188 * 3 && b[0] === 0x47 && b[188] === 0x47 && b[376] === 0x47) {
        r.type = 'ts';
      } else if (/^\s*</.test(head)) {
        r.type = 'html'; r.kind = 'provider_page';
      } else if (b.length > 8 && head.substr(4, 4) === 'ftyp') {
        r.type = 'mp4';
      } else {
        r.type = b.length ? 'unknown' : 'empty';
      }
      done(r);
    };
    x.onerror = function () { done({ kind: 'network', ms: Date.now() - t0 }); };
    x.ontimeout = function () { done({ kind: 'timeout' }); };
    x.send();
  }

  // ------------------------------------------------------ Recherche
  var FROM = 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿœæ', TO = 'aaaaaaceeeeiiiinooooouuuuyyoa';
  function fold(s) {
    s = String(s || '').toLowerCase();
    var out = '';
    for (var i = 0; i < s.length; i++) { var k = FROM.indexOf(s[i]); out += k < 0 ? s[i] : TO[k]; }
    return out;
  }
  /** Chaines et films dont le nom contient tous les mots (sans accents). */
  function search(catalog, q, limit) {
    var words = fold(q).split(/\s+/).filter(Boolean);
    if (!catalog || String(q || '').trim().length < 2 || !words.length) return [];
    var out = [];
    ['live', 'movie'].forEach(function (sec) {
      (catalog[sec] || []).some(function (c) {
        var n = fold(c.name);
        if (words.every(function (w) { return n.indexOf(w) >= 0; })) out.push({ section: sec, item: c });
        return out.length >= (limit || 60);
      });
    });
    return out.slice(0, limit || 60);
  }

  // ------------------------------------------------- Pays favoris
  var RE = /^(?:[\[|(]\s*([A-Za-z]{2,3})\s*[\]|)]|([A-Z]{2,3})\s*(?:\||:|-|»|•|\/)\s*)/;
  var NOT = ['VOD', 'TV', 'HD', 'FHD', 'UHD', 'SD', 'PPV', 'VIP', 'NEW', 'ALL', 'THE', 'XXX', '4K', 'EPG', 'MY', 'TOP'];
  function countryOf(g) {
    var m = RE.exec(String(g || '').trim());
    if (!m) return null;
    var c = (m[1] || m[2]).toUpperCase();
    return NOT.indexOf(c) >= 0 ? null : c;
  }
  function countries(groups) {
    var n = {};
    (groups || []).forEach(function (g) { var c = countryOf(g); if (c) n[c] = (n[c] || 0) + 1; });
    return Object.keys(n).map(function (k) { return [k, n[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
  }
  /** Categories des pays favoris d'abord, ordre garde. */
  function sortGroups(groups, favs) {
    if (!favs || !favs.length) return groups;
    var a = [], b = [];
    groups.forEach(function (g) { (favs.indexOf(countryOf(g)) >= 0 ? a : b).push(g); });
    return a.concat(b);
  }

  return {
    redact: redact, classify: classify, retryDelay: retryDelay, verdict: verdict, probe: probe,
    fold: fold, search: search, countryOf: countryOf, countries: countries, sortGroups: sortGroups,
  };
})();
if (typeof module !== 'undefined') module.exports = TvDiag;
