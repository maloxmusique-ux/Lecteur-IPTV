import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

/// Diagnostic d'un flux qui ne joue pas ou saccade (matchs en direct, etc.).
///
/// Regles :
///  * aucun identifiant IPTV dans le rapport (utilisateur, mot de passe,
///    jeton : tout est masque avant d'etre affiche ou copie) ;
///  * un flux protege par DRM est signale comme tel, jamais contourne.

/// Gravite d'un constat.
enum DiagLevel { ok, info, warn, error }

class DiagFinding {
  final DiagLevel level;

  /// Cle de traduction (diag.*) et valeurs a inserer.
  final String key;
  final List<Object> args;

  const DiagFinding(this.level, this.key, [this.args = const []]);
}

/// Famille du probleme, pour dire a l'utilisateur ou chercher.
enum DiagVerdict { none, network, provider, codec, drm, bandwidth, device }

/// Cause la plus probable d'apres les constats (la plus grave l'emporte).
DiagVerdict verdictOf(List<DiagFinding> findings) {
  const order = [
    DiagVerdict.drm, DiagVerdict.provider, DiagVerdict.network,
    DiagVerdict.codec, DiagVerdict.bandwidth, DiagVerdict.device,
  ];
  final found = <DiagVerdict>{};
  for (final f in findings) {
    if (f.level == DiagLevel.ok || f.level == DiagLevel.info) continue;
    switch (f.key) {
      case 'diag.drm':
        found.add(DiagVerdict.drm);
      case 'diag.http403' || 'diag.http404' || 'diag.http5xx' || 'diag.httpOther' ||
            'diag.html' || 'diag.hlsEmpty' || 'diag.empty':
        found.add(DiagVerdict.provider);
      case 'diag.timeout' || 'diag.network':
        found.add(DiagVerdict.network);
      case 'diag.slowNet' || 'diag.lowCache':
        found.add(DiagVerdict.bandwidth);
      case 'diag.drops' || 'diag.avsync' || 'diag.decoderDrops' || 'diag.voLate' || 'diag.interlacedOff':
        found.add(DiagVerdict.device);
      case 'diag.lastError':
        final kind = f.args.isEmpty ? '' : '${f.args.first}';
        if (kind.startsWith('codec')) found.add(DiagVerdict.codec);
        if (kind.startsWith('drm')) found.add(DiagVerdict.drm);
        if (kind.startsWith('http')) found.add(DiagVerdict.provider);
        if (kind.startsWith('network') || kind.startsWith('timeout')) found.add(DiagVerdict.network);
    }
  }
  for (final v in order) {
    if (found.contains(v)) return v;
  }
  return DiagVerdict.none;
}

class DiagReport {
  final DateTime at;
  final String url; // deja masquee
  final List<DiagFinding> findings;
  final Map<String, String> stats;

  const DiagReport(this.at, this.url, this.findings, this.stats);

  /// Cause la plus probable.
  DiagVerdict get verdict => verdictOf(findings);

  /// Pire niveau trouve.
  DiagLevel get level => findings.fold(
      DiagLevel.ok, (a, f) => f.level.index > a.index ? f.level : a);

  /// Rapport texte a copier (support). [t] traduit les cles.
  String toText(String Function(String key, List<Object> args) t) {
    final b = StringBuffer()
      ..writeln('Canalix, diagnostic du ${at.toIso8601String()}')
      ..writeln('Flux : $url')
      ..writeln('Cause probable : ${verdict.name}');
    for (final f in findings) {
      b.writeln('[${f.level.name}] ${t(f.key, f.args)}');
    }
    if (stats.isNotEmpty) {
      b.writeln('Lecteur :');
      stats.forEach((k, v) => b.writeln('  $k = ${redact(v)}'));
    }
    return b.toString();
  }
}

// ------------------------------------------------------------ Masquage

final _xtreamPath = RegExp(
    r'/(live|movie|series|timeshift|timeshifts)/([^/]+)/([^/]+)/',
    caseSensitive: false);
final _secretQuery = RegExp(
    r'([?&](?:username|user|password|pass|pwd|token|auth|key|signature|sig|hash|session|sid|uid)=)[^&#\s]*',
    caseSensitive: false);
final _userInfo = RegExp(r'(https?://)[^/@\s]+@', caseSensitive: false);
// Forme Xtream sans prefixe : http://hote:port/USER/PASS/123 (.ts optionnel)
final _xtreamShort = RegExp(r'(https?://[^/\s]+)/([^/\s]+)/([^/\s]+)/(\d+)(\.\w+)?(?=$|[?#\s])');

/// Masque les identifiants d'une adresse ou d'un texte (journaux, rapports).
String redact(String s) {
  var r = s.replaceAllMapped(_userInfo, (m) => '${m[1]}***@');
  r = r.replaceAllMapped(_xtreamPath, (m) => '/${m[1]}/***/***/');
  r = r.replaceAllMapped(_secretQuery, (m) => '${m[1]}***');
  r = r.replaceAllMapped(_xtreamShort,
      (m) => '${m[1]}/***/***/${m[4]}${m[5] ?? ''}');
  return r;
}

// --------------------------------------------------- Erreurs du lecteur

/// Famille d'une erreur de libmpv / ffmpeg (texte brut du lecteur).
enum ErrorKind { http403, http404, http5xx, network, timeout, demux, codec, drm, unknown }

ErrorKind classifyError(String e) {
  final s = e.toLowerCase();
  if (s.contains('403') || s.contains('forbidden') || s.contains('401') || s.contains('unauthorized')) {
    return ErrorKind.http403;
  }
  if (s.contains('404') || s.contains('not found')) return ErrorKind.http404;
  if (RegExp(r'\b5\d\d\b').hasMatch(s) || s.contains('server error') || s.contains('bad gateway')) {
    return ErrorKind.http5xx;
  }
  if (s.contains('drm') || s.contains('widevine') || s.contains('fairplay') ||
      s.contains('sample-aes') || s.contains('encrypted')) {
    return ErrorKind.drm;
  }
  if (s.contains('timed out') || s.contains('timeout') || s == 'stall') return ErrorKind.timeout;
  if (s.contains('connection') || s.contains('resolve') || s.contains('network') ||
      s.contains('tls') || s.contains('ssl') || s.contains('refused') || s.contains('reset')) {
    return ErrorKind.network;
  }
  if (s.contains('codec') || s.contains('decoder') || s.contains('unsupported')) return ErrorKind.codec;
  if (s.contains('demux') || s.contains('invalid data') || s.contains('format') ||
      s.contains('eof') || s.contains('unrecognized') || s.contains('failed to open')) {
    return ErrorKind.demux;
  }
  return ErrorKind.unknown;
}

/// Delai avant la prochaine tentative, ou null pour arreter.
///  * DRM : jamais (rien a gagner, et pas de contournement) ;
///  * acces refuse ou chaine introuvable : 5 essais (ne pas harceler le
///    fournisseur, qui peut bloquer le compte) ;
///  * direct : illimite ; film et serie : 4 essais.
/// Delai croissant : 2, 4, 8, puis 15 secondes au plus.
Duration? retryDelay(ErrorKind kind, int retries, {required bool live}) {
  if (kind == ErrorKind.drm) return null;
  if ((kind == ErrorKind.http403 || kind == ErrorKind.http404) && retries >= 5) return null;
  if (!live && retries >= 4) return null;
  final n = retries + 1;
  return Duration(seconds: n >= 4 ? 15 : 1 << n);
}

/// Cle du message quand les tentatives automatiques sont arretees.
String gaveUpMessageKey(String? lastError) =>
    switch (classifyError(lastError ?? '')) {
      ErrorKind.drm => 'diag.msgDrm',
      ErrorKind.http403 => 'diag.stop403',
      ErrorKind.http404 => 'diag.stop404',
      _ => 'diag.stopOther',
    };

/// Cle du message a montrer pendant la reconnexion.
String reconnectMessageKey(String? lastError, int retries) {
  if (lastError == null) return 'player.reconnecting';
  return switch (classifyError(lastError)) {
    ErrorKind.http403 => 'diag.msg403',
    ErrorKind.http404 => 'diag.msg404',
    ErrorKind.http5xx => 'diag.msg5xx',
    ErrorKind.drm => 'diag.msgDrm',
    ErrorKind.timeout || ErrorKind.network => 'diag.msgNetwork',
    _ => 'player.reconnecting',
  };
}

// ------------------------------------------------------- Analyse du flux

/// Le contenu ressemble-t-il a du MPEG-TS (octet de synchro 0x47 tous les 188) ?
bool looksLikeTs(Uint8List b) {
  if (b.length < 188 * 3) return false;
  for (var start = 0; start < 188; start++) {
    var ok = true;
    for (var i = start; i < start + 188 * 3; i += 188) {
      if (b[i] != 0x47) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/// Protection DRM annoncee dans une liste HLS ou un manifeste DASH.
bool hasDrm(String manifest) {
  final m = manifest.toLowerCase();
  if (m.contains('#ext-x-key') &&
      (m.contains('method=sample-aes') ||
          m.contains('com.apple.streamingkeydelivery') ||
          m.contains('com.widevine') ||
          m.contains('playready'))) {
    return true;
  }
  if (m.contains('#ext-x-session-key')) return true;
  if (m.contains('<contentprotection') &&
      (m.contains('edef8ba9') || m.contains('9a04f079') || m.contains('94ce86fb'))) {
    return true; // Widevine, PlayReady, FairPlay (DASH)
  }
  return false;
}

/// Premiere adresse de sous-liste ou de segment dans une liste HLS.
String? firstHlsUri(String playlist) {
  for (final raw in const LineSplitter().convert(playlist)) {
    final l = raw.trim();
    if (l.isNotEmpty && !l.startsWith('#')) return l;
  }
  return null;
}

/// Lecture des statistiques du lecteur (mpv) -> constats.
List<DiagFinding> analyseStats(Map<String, String> s, {Map<String, String>? earlier, Duration? gap}) {
  final out = <DiagFinding>[];
  final hw = s['hwdec-current'];
  if (hw != null) {
    out.add(DiagFinding(DiagLevel.info, hw == 'no' || hw.isEmpty ? 'diag.hwOff' : 'diag.hwOn', [hw]));
  }
  final interlaced = s['video-frame-info/interlaced'] == 'yes';
  if (interlaced) {
    // Sport en 1080i : sans desentrelacement, lignes en peigne et
    // mouvements saccades.
    final active = s['deinterlace-active'];
    if (active == 'no') {
      out.add(const DiagFinding(DiagLevel.warn, 'diag.interlacedOff'));
    } else {
      out.add(DiagFinding(DiagLevel.info, 'diag.interlaced', [s['deinterlace'] ?? '-']));
    }
  }
  int n(Map<String, String>? m, String k) => int.tryParse(m?[k] ?? '') ?? 0;
  if (earlier != null && gap != null && gap.inSeconds > 0) {
    double perMin(String k) => (n(s, k) - n(earlier, k)) * 60 / gap.inSeconds;
    // Decodeur trop lent (image jamais decodee) ou affichage trop lent
    // (image decodee mais jetee) : causes et remedes differents.
    final dec = perMin('decoder-frame-drop-count');
    final vo = perMin('frame-drop-count');
    if (dec >= 30) {
      out.add(DiagFinding(DiagLevel.warn, 'diag.decoderDrops', [dec.round()]));
    }
    if (vo >= 30) {
      out.add(DiagFinding(DiagLevel.warn, 'diag.drops', [vo.round()]));
    }
    final late = perMin('vo-delayed-frame-count');
    if (late >= 60 && vo < 30) {
      out.add(DiagFinding(DiagLevel.warn, 'diag.voLate', [late.round()]));
    }
  }
  // Cadence du flux et de l'ecran : 50 images/s (sport europeen) sur un
  // ecran a 60 Hz = une image doublee toutes les 5 : saccade reguliere.
  final fps = double.tryParse(s['container-fps'] ?? s['estimated-vf-fps'] ?? '');
  final hz = double.tryParse(s['display-fps'] ?? '');
  if (fps != null && hz != null && fps >= 20 && hz >= 20) {
    final ratio = hz / fps;
    final nearInt = (ratio - ratio.round()).abs() < 0.02 && ratio.round() >= 1;
    if (!nearInt) {
      out.add(DiagFinding(DiagLevel.info, 'diag.fpsMismatch',
          [fps.toStringAsFixed(fps % 1 == 0 ? 0 : 2), hz.round()]));
    }
  }
  final avsync = double.tryParse(s['avsync'] ?? '');
  if (avsync != null && avsync.abs() > 0.2) {
    out.add(DiagFinding(DiagLevel.warn, 'diag.avsync', [(avsync * 1000).round()]));
  }
  final cache = double.tryParse(s['demuxer-cache-duration'] ?? '');
  final speed = double.tryParse(s['cache-speed'] ?? ''); // octets/s
  final vbr = double.tryParse(s['video-bitrate'] ?? ''); // bits/s
  if (speed != null && vbr != null && vbr > 0 && speed * 8 < vbr * 1.1) {
    out.add(DiagFinding(DiagLevel.warn, 'diag.slowNet',
        [(speed * 8 / 1e6).toStringAsFixed(1), (vbr / 1e6).toStringAsFixed(1)]));
  } else if (cache != null && cache < 2) {
    out.add(DiagFinding(DiagLevel.warn, 'diag.lowCache', [cache.toStringAsFixed(1)]));
  }
  return out;
}

/// Teste le flux directement (sans le lecteur) : reponse du serveur,
/// redirections, type de flux, DRM, premiers octets.
Future<List<DiagFinding>> probeStream(String url, Map<String, String> headers,
    {http.Client? client, Duration timeout = const Duration(seconds: 10)}) async {
  final c = client ?? http.Client();
  final out = <DiagFinding>[];
  try {
    final sw = Stopwatch()..start();
    final req = http.Request('GET', Uri.parse(url))
      ..headers.addAll(headers)
      ..headers['Range'] = 'bytes=0-262143'
      ..followRedirects = true;
    final res = await c.send(req).timeout(timeout);
    final ms = sw.elapsedMilliseconds;
    final code = res.statusCode;
    if (code == 401 || code == 403) {
      out.add(DiagFinding(DiagLevel.error, 'diag.http403', [code]));
      await res.stream.drain<void>();
      return out;
    }
    if (code == 404 || code == 410) {
      out.add(DiagFinding(DiagLevel.error, 'diag.http404', [code]));
      await res.stream.drain<void>();
      return out;
    }
    if (code >= 500) {
      out.add(DiagFinding(DiagLevel.error, 'diag.http5xx', [code]));
      await res.stream.drain<void>();
      return out;
    }
    if (code >= 400) {
      out.add(DiagFinding(DiagLevel.error, 'diag.httpOther', [code]));
      await res.stream.drain<void>();
      return out;
    }
    out.add(DiagFinding(ms > 3000 ? DiagLevel.warn : DiagLevel.ok, 'diag.httpOk', [code, ms]));
    // On lit au plus 256 Ko, en 6 secondes au plus.
    final bytes = BytesBuilder(copy: false);
    final sw2 = Stopwatch()..start();
    await for (final chunk in res.stream.timeout(const Duration(seconds: 6))) {
      bytes.add(chunk);
      if (bytes.length >= 262144 || sw2.elapsed > const Duration(seconds: 6)) break;
    }
    final data = bytes.takeBytes();
    final secs = sw2.elapsedMilliseconds / 1000;
    final type = (res.headers['content-type'] ?? '').toLowerCase();
    final head = utf8.decode(data.take(4096).toList(), allowMalformed: true);
    final finalUrl = res.request?.url ?? Uri.parse(url);
    if (head.startsWith('#EXTM3U')) {
      final text = utf8.decode(data, allowMalformed: true);
      if (hasDrm(text)) {
        out.add(const DiagFinding(DiagLevel.error, 'diag.drm'));
        return out;
      }
      out.add(const DiagFinding(DiagLevel.ok, 'diag.hls'));
      final next = firstHlsUri(text);
      if (next == null) {
        out.add(const DiagFinding(DiagLevel.warn, 'diag.hlsEmpty'));
      } else if (text.contains('#EXT-X-STREAM-INF') || next.contains('.m3u8')) {
        // Liste principale : on teste la premiere qualite.
        out.addAll((await probeStream(finalUrl.resolve(next).toString(), headers,
                client: c, timeout: timeout))
            .where((f) => f.key != 'diag.httpOk'));
      } else {
        final seg = await probeStream(finalUrl.resolve(next).toString(), headers,
            client: c, timeout: timeout);
        out.addAll(seg.where((f) => f.key != 'diag.httpOk' || f.level != DiagLevel.ok));
      }
    } else if (head.contains('<MPD') || type.contains('dash+xml')) {
      final text = utf8.decode(data, allowMalformed: true);
      out.add(DiagFinding(hasDrm(text) ? DiagLevel.error : DiagLevel.ok,
          hasDrm(text) ? 'diag.drm' : 'diag.dash'));
    } else if (looksLikeTs(data)) {
      out.add(const DiagFinding(DiagLevel.ok, 'diag.ts'));
    } else if (data.length > 8 && String.fromCharCodes(data.sublist(4, 8)) == 'ftyp') {
      out.add(const DiagFinding(DiagLevel.ok, 'diag.mp4'));
    } else if (type.contains('text/html') || head.trimLeft().startsWith('<')) {
      out.add(const DiagFinding(DiagLevel.error, 'diag.html'));
    } else if (data.isEmpty) {
      out.add(const DiagFinding(DiagLevel.error, 'diag.empty'));
    } else {
      out.add(DiagFinding(DiagLevel.info, 'diag.unknownType', [type.isEmpty ? '?' : type]));
    }
    // Debit mesure sur ce petit echantillon (indicatif).
    if (data.length > 65536 && secs > 0.2) {
      out.add(DiagFinding(DiagLevel.info, 'diag.speed',
          [(data.length * 8 / secs / 1e6).toStringAsFixed(1)]));
    }
  } on TimeoutException {
    out.add(const DiagFinding(DiagLevel.error, 'diag.timeout'));
  } catch (e) {
    out.add(DiagFinding(DiagLevel.error, 'diag.network', [redact('$e')]));
  } finally {
    if (client == null) c.close();
  }
  return out;
}
