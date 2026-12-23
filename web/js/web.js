// Canalix sur le web : code d'acces, liste de l'utilisateur, lecteur.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var PAGE = 150;
  var DEMO = '#EXTM3U\n' +
    '#EXTINF:-1 group-title="Démonstration",Apple BipBop (test HLS)\nhttps://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8\n' +
    '#EXTINF:-1 group-title="Démonstration",Big Buck Bunny (Blender, CC-BY)\nhttps://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8\n' +
    '#EXTINF:-1 group-title="Démonstration",Sintel (Blender, CC-BY)\nhttps://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8\n' +
    '#EXTINF:-1 group-title="Démonstration",Tears of Steel (Blender, CC-BY)\nhttps://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8\n';

  var S = { src: null, cat: null, kind: 'live', group: '', q: '', shown: PAGE, playing: null };

  // ---------- Outils ----------
  function show(id) {
    ['gate', 'setup', 'main'].forEach(function (s) { $(s).classList.toggle('hidden', s !== id); });
  }
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 3500);
  }
  function busy(on, text) {
    $('loading').classList.toggle('hidden', !on);
    if (text) $('loading-text').textContent = text;
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function initials(name) {
    var w = String(name || '').match(/[\p{L}\p{N}]+/gu) || [];
    return ((w[0] || '?').charAt(0) + (w[1] ? w[1].charAt(0) : '')).toUpperCase();
  }
  function insecure(url) { return location.protocol === 'https:' && /^http:\/\//i.test(url || ''); }

  // ---------- Acces ----------
  function hasAccess(i) { return i && i.status === 'active' && !!i.plan; }

  var CODE_ERRORS = {
    invalid_code: "Ce code n'existe pas. Vérifie les lettres et les chiffres.",
    already_redeemed: 'Ce code a déjà été utilisé sur cet appareil.',
    used: 'Ce code a déjà été utilisé.',
    already_lifetime: 'Cet appareil a déjà un accès à vie.',
    already_subscribed: 'Cet appareil a déjà un accès actif.',
  };
  function codeError(e) {
    var m = String((e && e.message) || e || '');
    for (var k in CODE_ERRORS) if (m.indexOf(k) >= 0) return CODE_ERRORS[k];
    if (/rate|too_many|429/i.test(m)) return 'Trop d\'essais. Réessaie dans quelques minutes.';
    if (/fetch|network|Failed/i.test(m)) return 'Pas de connexion au serveur. Vérifie Internet et réessaie.';
    return 'Le code n\'a pas pu être vérifié. Réessaie.';
  }

  $('gate-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var code = $('gate-code').value.trim();
    if (!code) { $('gate-error').textContent = 'Entre ton code.'; return; }
    $('gate-error').textContent = '';
    $('gate-btn').disabled = true;
    License.redeem(code).then(function (i) {
      if (!hasAccess(i)) throw new Error('no_access');
      toast('Accès débloqué. Bienvenue !');
      afterAccess();
    }).catch(function (e) {
      $('gate-error').textContent = codeError(e);
    }).then(function () { $('gate-btn').disabled = false; });
  });

  // ---------- Source ----------
  var setupKind = 'm3u';
  Array.prototype.forEach.call(document.querySelectorAll('#setup-seg .seg-btn'), function (b) {
    b.addEventListener('click', function () {
      setupKind = b.dataset.kind;
      document.querySelectorAll('#setup-seg .seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
      $('f-m3u').classList.toggle('hidden', setupKind !== 'm3u');
      $('f-xtream').classList.toggle('hidden', setupKind !== 'xtream');
      $('setup-error').textContent = '';
    });
  });

  function loadError(e, src) {
    var m = String((e && e.message) || e || '');
    var addr = src.kind === 'xtream' ? src.server : src.url;
    if (insecure(addr) || (src.kind === 'xtream' && !/^https:/i.test(addr || ''))) {
      return 'Ton navigateur bloque cette adresse parce qu\'elle commence par « http » (non sécurisée). Utilise une adresse « https » si ton fournisseur en a une.';
    }
    if (m === 'auth') return 'Nom d\'utilisateur ou mot de passe refusé par le fournisseur.';
    if (m === 'format') return 'Cette adresse ne contient pas une liste de lecture.';
    if (m === 'timeout') return 'Le fournisseur ne répond pas. Réessaie plus tard.';
    if (/HTTP 4/.test(m)) return 'Le fournisseur refuse l\'accès (' + m + ').';
    return 'Impossible de lire la liste depuis le navigateur. Le fournisseur ne l\'autorise peut-être pas sur le web.';
  }

  function useSource(src, catalog) {
    S.src = src; S.cat = catalog; S.kind = catalog.live.length ? 'live' : 'movie';
    S.group = ''; S.q = ''; $('q').value = '';
    Store.set('web_source', src);
    show('main'); render();
  }

  function loadSource(src) {
    if (src.kind === 'demo') return Promise.resolve(Api.parseM3u ? demoCatalog() : null);
    return Api.load(src);
  }
  function demoCatalog() {
    var live = Api.parseM3u(DEMO);
    return { live: live, movie: [], groups: { live: ['Démonstration'], movie: [] } };
  }

  $('setup-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var src = setupKind === 'm3u'
      ? { kind: 'm3u', url: $('m-url').value.trim() }
      : { kind: 'xtream', server: $('x-server').value.trim(), user: $('x-user').value.trim(), pass: $('x-pass').value };
    if (src.kind === 'm3u' && !src.url) { $('setup-error').textContent = 'Entre l\'adresse de ta liste.'; return; }
    if (src.kind === 'xtream' && (!src.server || !src.user)) { $('setup-error').textContent = 'Remplis le serveur et le nom d\'utilisateur.'; return; }
    $('setup-error').textContent = '';
    busy(true, 'Chargement de ta liste…');
    loadSource(src).then(function (cat) { useSource(src, cat); })
      .catch(function (e) { $('setup-error').textContent = loadError(e, src); })
      .then(function () { busy(false); });
  });
  $('setup-demo').addEventListener('click', function () { useSource({ kind: 'demo' }, demoCatalog()); });

  // ---------- Liste ----------
  function items() {
    var list = (S.cat && S.cat[S.kind]) || [];
    if (S.group) list = list.filter(function (c) { return c.group === S.group; });
    if (S.q) {
      var q = S.q.toLowerCase();
      list = list.filter(function (c) { return c.name.toLowerCase().indexOf(q) >= 0; });
    }
    return list;
  }

  function renderGroups() {
    var all = (S.cat && S.cat[S.kind]) || [];
    var counts = {};
    all.forEach(function (c) { counts[c.group] = (counts[c.group] || 0) + 1; });
    var gs = (S.cat && S.cat.groups[S.kind]) || [];
    var box = $('groups'); box.textContent = '';
    var sel = $('groups-select'); sel.textContent = '';
    function add(g, label, n) {
      var b = el('button', 'group' + (S.group === g ? ' active' : ''));
      b.type = 'button';
      b.appendChild(el('span', null, label)); b.appendChild(el('span', null, String(n)));
      b.addEventListener('click', function () { S.group = g; S.shown = PAGE; render(); });
      box.appendChild(b);
      var o = el('option', null, label + ' (' + n + ')'); o.value = g; if (S.group === g) o.selected = true;
      sel.appendChild(o);
    }
    add('', 'Toutes les catégories', all.length);
    gs.forEach(function (g) { add(g, g || 'Sans catégorie', counts[g] || 0); });
  }
  $('groups-select').addEventListener('change', function () { S.group = this.value; S.shown = PAGE; render(); });

  function renderList() {
    var list = items(), box = $('list');
    box.textContent = '';
    $('count').textContent = list.length + (S.kind === 'live' ? ' chaîne' : ' film') + (list.length > 1 ? 's' : '');
    list.slice(0, S.shown).forEach(function (c) {
      var b = el('button', 'item' + (S.playing && S.playing.id === c.id ? ' playing' : ''));
      b.type = 'button';
      var th = el('div', 'thumb');
      if (c.logo && !insecure(c.logo)) {
        var img = new Image(); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
        img.onerror = function () { th.textContent = initials(c.name); };
        img.src = c.logo; th.appendChild(img);
      } else th.textContent = initials(c.name);
      b.appendChild(th);
      b.appendChild(el('div', 'item-name', c.name));
      b.addEventListener('click', function () { play(c); });
      box.appendChild(b);
    });
    if (list.length > S.shown) {
      var more = el('button', 'btn more', 'Afficher plus');
      more.type = 'button';
      more.addEventListener('click', function () { S.shown += PAGE; renderList(); });
      box.appendChild(more);
    }
    if (!list.length) box.appendChild(el('p', 'muted', S.q ? 'Aucun résultat.' : 'Cette liste est vide.'));
  }

  function render() {
    document.querySelectorAll('#kind-seg .seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.kind === S.kind);
      b.classList.toggle('hidden', b.dataset.kind === 'movie' && !(S.cat && S.cat.movie.length));
    });
    renderGroups(); renderList();
  }

  document.querySelectorAll('#kind-seg .seg-btn').forEach(function (b) {
    b.addEventListener('click', function () { S.kind = b.dataset.kind; S.group = ''; S.shown = PAGE; render(); });
  });
  var qTimer;
  $('q').addEventListener('input', function () {
    var v = this.value.trim();
    clearTimeout(qTimer);
    qTimer = setTimeout(function () { S.q = v; S.shown = PAGE; renderList(); }, 150);
  });

  // ---------- Lecteur ----------
  var video = $('video'), hls = null, retries = 0, retryTimer = null;
  function msg(t) { $('player-msg').textContent = t || ''; $('player-msg').classList.toggle('hidden', !t); }
  function stop() {
    clearTimeout(retryTimer);
    if (hls) { hls.destroy(); hls = null; }
    video.pause(); video.removeAttribute('src'); try { video.load(); } catch (e) {}
  }
  function start(url) {
    stop();
    var isHls = /\.m3u8(\?|$)/i.test(url) || /\/live\//.test(url);
    if (isHls && !video.canPlayType('application/vnd.apple.mpegurl') && window.Hls && Hls.isSupported()) {
      hls = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 30 });
      hls.on(Hls.Events.ERROR, function (_, d) { if (d.fatal) fail(d.response && d.response.code); });
      hls.loadSource(url); hls.attachMedia(video);
    } else {
      video.src = url;
    }
    var p = video.play();
    if (p && p.catch) p.catch(function () { msg('Touche la lecture pour démarrer.'); });
  }
  function fail(code) {
    if (!S.playing) return;
    if (code === 401 || code === 403) { msg('Le fournisseur refuse l\'accès à cette chaîne.'); return; }
    if (retries >= 3) { msg('Cette vidéo ne joue pas dans le navigateur. Essaie une autre chaîne.'); return; }
    retries++;
    msg('Reconnexion…');
    retryTimer = setTimeout(function () { if (S.playing) start(S.playing.url); }, 1500 * retries);
  }
  video.addEventListener('playing', function () { retries = 0; msg(''); });
  video.addEventListener('waiting', function () { if (!video.paused) msg(''); });
  video.addEventListener('error', function () { fail(); });

  function play(c) {
    S.playing = c; retries = 0;
    $('now-title').textContent = c.name;
    $('now-epg').textContent = '';
    renderList();
    if (insecure(c.url)) {
      stop();
      msg('Cette chaîne utilise une adresse « http » que ton navigateur bloque sur un site sécurisé.');
      return;
    }
    msg('Chargement…');
    start(c.url);
    if (window.innerWidth <= 760) window.scrollTo({ top: 0, behavior: 'smooth' });
    if (S.src && S.src.kind === 'xtream' && c.sid) {
      Api.nowNext(S.src, c).then(function (l) {
        if (S.playing !== c || !l.length) return;
        var f = function (t) { return new Date(t).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }); };
        $('now-epg').textContent = 'En ce moment : ' + l[0].title + ' (' + f(l[0].start) + ' à ' + f(l[0].stop) + ')' +
          (l[1] ? ' · Ensuite : ' + l[1].title : '');
      });
    }
  }

  // ---------- Menu ----------
  function openMenu() {
    var i = License.info();
    var plan = i && i.plan === 'lifetime' ? 'Accès à vie' : (i && i.expiresAt ? 'Accès jusqu\'au ' + new Date(i.expiresAt).toLocaleDateString('fr-CA') : 'Accès actif');
    $('menu-info').textContent = plan + ' · Appareil ' + License.mac();
    $('menu').classList.remove('hidden');
  }
  function closeMenu() { $('menu').classList.add('hidden'); }
  $('menu-btn').addEventListener('click', openMenu);
  $('m-close').addEventListener('click', closeMenu);
  $('menu').addEventListener('click', function (e) { if (e.target === this) closeMenu(); });
  $('m-source').addEventListener('click', function () {
    closeMenu(); stop(); S.playing = null; Store.del('web_source'); show('setup');
  });
  $('m-refresh').addEventListener('click', function () {
    closeMenu(); if (!S.src) return;
    busy(true, 'Rechargement…');
    loadSource(S.src).then(function (cat) { useSource(S.src, cat); toast('Liste rechargée.'); })
      .catch(function (e) { toast(loadError(e, S.src)); }).then(function () { busy(false); });
  });
  $('m-forget').addEventListener('click', function () {
    if (!window.confirm('Oublier ta liste sur ce navigateur ? Ton accès reste lié à cet appareil.')) return;
    closeMenu(); stop(); Store.del('web_source'); S.src = null; S.cat = null; S.playing = null; show('setup');
  });

  // ---------- Demarrage ----------
  function afterAccess() {
    var src = Store.get('web_source', null);
    if (!src) { show('setup'); return; }
    if (src.kind === 'demo') { useSource(src, demoCatalog()); return; }
    busy(true, 'Chargement de ta liste…');
    Api.load(src).then(function (cat) { useSource(src, cat); })
      .catch(function (e) { show('setup'); $('setup-error').textContent = loadError(e, src); })
      .then(function () { busy(false); });
  }

  function boot() {
    if (License.misconfigured) { show('gate'); $('gate-error').textContent = 'Version mal configurée.'; return; }
    if (hasAccess(License.info())) afterAccess(); else show('gate');
    // Verification aupres du serveur (licence signee).
    License.refresh().then(function (i) {
      if (hasAccess(i)) { if (!$('gate').classList.contains('hidden')) afterAccess(); }
      else { stop(); show('gate'); }
    });
  }
  boot();
})();
