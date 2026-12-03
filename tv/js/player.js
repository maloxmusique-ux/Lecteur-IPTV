// Lecteur : AVPlay sur Samsung (le plus fiable pour HLS et MPEG-TS),
// balise <video> ailleurs (LG lit le HLS nativement, hls.js dans un navigateur).
var Player = (function () {
  var stage = document.getElementById('stage');
  var video = document.getElementById('video');
  var avEl = document.getElementById('avplay');
  var useAv = !!(window.webapis && webapis.avplay);
  var hls = null, current = null, retries = 0, retryTimer = null;
  var lastError = null, gaveUp = false, state = 'stopped';
  var listeners = { state: [] };

  function emit(s) { state = s; listeners.state.forEach(function (f) { f(s, lastError); }); }

  /** Place la video dans un rectangle de l'ecran (apercu) ou en plein ecran. */
  function place(rect) {
    stage.classList.remove('hidden');
    if (!rect) {
      stage.classList.add('full');
      stage.style.left = stage.style.top = '0px';
    } else {
      stage.classList.remove('full');
      stage.style.left = rect.left + 'px'; stage.style.top = rect.top + 'px';
      stage.style.width = rect.width + 'px'; stage.style.height = rect.height + 'px';
    }
    if (useAv) {
      var r = rect || { left: 0, top: 0, width: 1920, height: 1080 };
      try { webapis.avplay.setDisplayRect(Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)); } catch (e) {}
    }
  }

  function stopInternal() {
    clearTimeout(retryTimer);
    if (useAv) { try { webapis.avplay.stop(); webapis.avplay.close(); } catch (e) {} return; }
    if (hls) { hls.destroy(); hls = null; }
    video.pause(); video.removeAttribute('src'); try { video.load(); } catch (e) {}
  }

  function start(url) {
    stopInternal();
    emit('loading');
    if (useAv) {
      avEl.classList.remove('hidden'); video.classList.add('hidden');
      try {
        webapis.avplay.open(url);
        webapis.avplay.setListener({
          onbufferingstart: function () { emit('loading'); },
          onbufferingcomplete: function () { emit('playing'); },
          onerror: function (type) { fail({ av: String(type || '') }); },
          onstreamcompleted: function () { emit('ended'); },
        });
        place(stage.classList.contains('full') ? null : stage.getBoundingClientRect());
        webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
        webapis.avplay.prepareAsync(function () { webapis.avplay.play(); retries = 0; lastError = null; emit('playing'); },
          function (e) { fail({ av: String((e && e.name) || e || '') }); });
      } catch (e) { fail({ av: String((e && e.name) || e || '') }); }
      return;
    }
    avEl.classList.add('hidden'); video.classList.remove('hidden');
    var isHls = /\.m3u8(\?|$)/i.test(url);
    if (isHls && !video.canPlayType('application/vnd.apple.mpegurl') && window.Hls && Hls.isSupported()) {
      hls = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 30 });
      hls.on(Hls.Events.ERROR, function (_, d) {
        if (d.fatal) fail({ http: d.response && d.response.code, text: d.details || d.type });
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else {
      video.src = url;
    }
    var p = video.play();
    if (p && p.catch) p.catch(function () {});
  }

  // Reconnexion automatique : DRM jamais, acces refuse ou chaine introuvable
  // 5 fois, direct sans limite (delai jusqu'a 15 s), film 4 fois.
  function fail(info) {
    if (!current) return;
    var kind = TvDiag.classify(info);
    lastError = { kind: kind, detail: TvDiag.redact((info && (info.av || info.text)) || ''), http: info && info.http };
    var delay = TvDiag.retryDelay(kind, retries, current.live !== false);
    clearTimeout(retryTimer);
    if (delay < 0) { gaveUp = true; emit('failed'); return; }
    retries++;
    emit('reconnecting');
    retryTimer = setTimeout(function () { if (current) start(current.url); }, delay);
  }

  video.addEventListener('playing', function () { retries = 0; lastError = null; gaveUp = false; emit('playing'); });
  video.addEventListener('waiting', function () { emit('loading'); });
  video.addEventListener('error', function () { fail({ media: video.error && video.error.code }); });

  return {
    on: function (ev, f) { listeners[ev].push(f); },
    play: function (ch, rect) { current = ch; retries = 0; gaveUp = false; lastError = null; place(rect); start(ch.url); },
    /** « Reessayer » apres un arret des tentatives. */
    retryNow: function () { if (!current) return; retries = 0; gaveUp = false; lastError = null; start(current.url); },
    lastError: function () { return lastError; },
    gaveUp: function () { return gaveUp; },
    state: function () { return state; },
    retries: function () { return retries; },
    engine: function () { return useAv ? 'AVPlay (Samsung)' : (hls ? 'hls.js' : 'video HTML5'); },
    current: function () { return current; },
    place: place,
    fullscreen: function (on, rect) { place(on ? null : rect); },
    isFull: function () { return stage.classList.contains('full'); },
    stop: function () { current = null; gaveUp = false; stopInternal(); stage.classList.add('hidden'); emit('stopped'); },
    pauseToggle: function () {
      if (useAv) { try { var s = webapis.avplay.getState(); s === 'PLAYING' ? webapis.avplay.pause() : webapis.avplay.play(); } catch (e) {} return; }
      video.paused ? video.play() : video.pause();
    },
    suspend: function () { if (useAv) { try { webapis.avplay.suspend(); } catch (e) {} } else video.pause(); },
    restore: function () { if (useAv) { try { webapis.avplay.restore(); } catch (e) {} } else if (current) video.play(); },
  };
})();
