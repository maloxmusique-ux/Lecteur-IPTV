import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:streamflow/player/diagnostics.dart';

void main() {
  group('masquage des identifiants', () {
    test('Xtream live, film, serie', () {
      expect(redact('http://ex.com:8080/live/jean/secret123/4567.ts'),
          'http://ex.com:8080/live/***/***/4567.ts');
      expect(redact('http://ex.com/movie/jean/secret/99.mkv'), 'http://ex.com/movie/***/***/99.mkv');
      expect(redact('http://ex.com/series/jean/secret/12.mp4'), 'http://ex.com/series/***/***/12.mp4');
    });
    test('forme courte, parametres et user:pass@', () {
      expect(redact('http://ex.com:80/jean/secret/4567'), 'http://ex.com:80/***/***/4567');
      expect(redact('http://ex.com/get.php?username=jean&password=secret&type=m3u'),
          'http://ex.com/get.php?username=***&password=***&type=m3u');
      expect(redact('https://jean:secret@ex.com/a.m3u8?token=abc'), 'https://***@ex.com/a.m3u8?token=***');
    });
    test('texte d\'erreur du lecteur', () {
      final e = redact('Failed to open http://ex.com/live/jean/secret/1.ts: 403 Forbidden');
      expect(e.contains('jean'), isFalse);
      expect(e.contains('secret'), isFalse);
    });
  });

  test('classement des erreurs', () {
    expect(classifyError('HTTP error 403 Forbidden'), ErrorKind.http403);
    expect(classifyError('http: HTTP error 404 Not Found'), ErrorKind.http404);
    expect(classifyError('HTTP error 502 Bad Gateway'), ErrorKind.http5xx);
    expect(classifyError('stall'), ErrorKind.timeout);
    expect(classifyError('Connection reset by peer'), ErrorKind.network);
    expect(classifyError('Failed to recognize file format.'), ErrorKind.demux);
    expect(reconnectMessageKey('HTTP error 403', 2), 'diag.msg403');
    expect(reconnectMessageKey(null, 0), 'player.reconnecting');
  });

  test('MPEG-TS reconnu, DRM detectee', () {
    final ts = Uint8List(188 * 4);
    for (var i = 0; i < ts.length; i += 188) {
      ts[i] = 0x47;
    }
    expect(looksLikeTs(ts), isTrue);
    expect(looksLikeTs(Uint8List(188 * 4)), isFalse);
    expect(hasDrm('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"'), isTrue);
    expect(hasDrm('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.bin"'), isFalse);
    expect(hasDrm('<MPD><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/></MPD>'), isTrue);
  });

  test('statistiques : images perdues, decalage, reseau lent', () {
    final f = analyseStats({
      'hwdec-current': 'no',
      'frame-drop-count': '60',
      'decoder-frame-drop-count': '0',
      'avsync': '0.35',
      'cache-speed': '500000', // 4 Mb/s
      'video-bitrate': '8000000',
      'video-frame-info/interlaced': 'yes',
      'deinterlace': 'yes',
    }, earlier: {'frame-drop-count': '0', 'decoder-frame-drop-count': '0'}, gap: const Duration(seconds: 10));
    final keys = f.map((e) => e.key).toList();
    expect(keys, containsAll(['diag.hwOff', 'diag.drops', 'diag.avsync', 'diag.slowNet', 'diag.interlaced']));
  });

  test('V3.2 sport : decodeur lent et affichage lent distingues', () {
    final f = analyseStats({
      'frame-drop-count': '0',
      'decoder-frame-drop-count': '40',
      'vo-delayed-frame-count': '200',
    }, earlier: {'frame-drop-count': '0', 'decoder-frame-drop-count': '0', 'vo-delayed-frame-count': '0'},
        gap: const Duration(seconds: 30));
    final keys = f.map((e) => e.key).toList();
    expect(keys, contains('diag.decoderDrops'));
    expect(keys, isNot(contains('diag.drops')));
    expect(keys, contains('diag.voLate'));
    expect(verdictOf(f), DiagVerdict.device);
  });

  test('V3.2 sport : 50 images/s sur ecran 60 Hz signale, 50 sur 50 ou 30 sur 60 non', () {
    String? mismatch(String fps, String hz) => analyseStats({'container-fps': fps, 'display-fps': hz})
        .where((e) => e.key == 'diag.fpsMismatch').firstOrNull?.args.join('/');
    expect(mismatch('50', '60'), '50/60');
    expect(mismatch('59.94', '60.0'), isNull);
    expect(mismatch('25', '50'), isNull);
    expect(mismatch('30', '60'), isNull);
    expect(mismatch('25', '60'), '25/60');
  });

  test('V3.2 sport : entrelace sans desentrelacement actif = avertissement', () {
    final off = analyseStats({'video-frame-info/interlaced': 'yes', 'deinterlace-active': 'no'});
    expect(off.single.key, 'diag.interlacedOff');
    expect(off.single.level, DiagLevel.warn);
    final on = analyseStats({'video-frame-info/interlaced': 'yes', 'deinterlace': 'auto', 'deinterlace-active': 'yes'});
    expect(on.single.key, 'diag.interlaced');
  });

  test('V3.2 : aucun identifiant dans le rapport de diagnostic', () {
    final r = DiagReport(DateTime(2026, 12, 3), redact('http://h.tv:8080/live/marc/s3cret/123.ts'),
        const [], {'path': 'http://h.tv:8080/marc/s3cret/123'});
    final text = r.toText((k, a) => k);
    expect(text.contains('marc'), isFalse);
    expect(text.contains('s3cret'), isFalse);
  });

  group('test du serveur', () {
    test('403 : acces refuse', () async {
      final c = MockClient((_) async => http.Response('', 403));
      final f = await probeStream('http://ex.com/live/u/p/1.ts', {}, client: c);
      expect(f.single.key, 'diag.http403');
    });
    test('page web au lieu de la video', () async {
      final c = MockClient((_) async =>
          http.Response('<html>Account expired</html>', 200, headers: {'content-type': 'text/html'}));
      final f = await probeStream('http://ex.com/live/u/p/1.ts', {}, client: c);
      expect(f.map((e) => e.key), contains('diag.html'));
    });
    test('HLS principal -> qualite -> segment TS', () async {
      final seg = Uint8List(188 * 400);
      for (var i = 0; i < seg.length; i += 188) {
        seg[i] = 0x47;
      }
      final c = MockClient((req) async {
        final p = req.url.path;
        if (p.endsWith('master.m3u8')) {
          return http.Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000\nhd/index.m3u8\n', 200);
        }
        if (p.endsWith('hd/index.m3u8')) {
          return http.Response('#EXTM3U\n#EXTINF:6,\nseg1.ts\n', 200);
        }
        if (p.endsWith('hd/seg1.ts')) return http.Response.bytes(seg, 206);
        return http.Response('', 404);
      });
      final f = await probeStream('http://ex.com/x/master.m3u8', {}, client: c);
      final keys = f.map((e) => e.key).toList();
      expect(keys, containsAll(['diag.httpOk', 'diag.hls', 'diag.ts']));
      expect(keys, isNot(contains('diag.http404')));
    });
    test('DRM : signalee, rien d\'autre tente', () async {
      final c = MockClient((_) async => http.Response(
          '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:6,\na.ts\n', 200));
      final f = await probeStream('http://ex.com/a.m3u8', {}, client: c);
      expect(f.last.key, 'diag.drm');
    });
  });

  test('rapport sans identifiants', () {
    final r = DiagReport(DateTime(2026), redact('http://ex.com/live/jean/secret/1.ts'),
        const [DiagFinding(DiagLevel.error, 'diag.lastError', ['http403 (x)'])],
        {'path': 'http://ex.com/live/jean/secret/1.ts'});
    final text = r.toText((k, a) => '$k ${a.join(',')}');
    expect(text.contains('secret'), isFalse);
    expect(utf8.encode(text).isNotEmpty, isTrue);
  });

  test('politique de reconnexion : DRM jamais, 403/404 cinq fois, direct illimite', () {
    expect(retryDelay(ErrorKind.drm, 0, live: true), isNull);
    expect(retryDelay(ErrorKind.http403, 4, live: true), isNotNull);
    expect(retryDelay(ErrorKind.http403, 5, live: true), isNull);
    expect(retryDelay(ErrorKind.network, 500, live: true), const Duration(seconds: 15));
    expect(retryDelay(ErrorKind.network, 4, live: false), isNull);
    expect(retryDelay(ErrorKind.timeout, 0, live: true), const Duration(seconds: 2));
    expect(gaveUpMessageKey('HTTP error 403'), 'diag.stop403');
  });

  test('cause probable : reseau, fournisseur, debit, appareil, DRM, codec', () {
    DiagFinding f(DiagLevel l, String k, [List<Object> a = const []]) => DiagFinding(l, k, a);
    expect(verdictOf([f(DiagLevel.error, 'diag.http403', [403])]), DiagVerdict.provider);
    expect(verdictOf([f(DiagLevel.error, 'diag.timeout')]), DiagVerdict.network);
    expect(verdictOf([f(DiagLevel.warn, 'diag.slowNet', ['3', '8'])]), DiagVerdict.bandwidth);
    expect(verdictOf([f(DiagLevel.warn, 'diag.drops', [60])]), DiagVerdict.device);
    expect(verdictOf([f(DiagLevel.warn, 'diag.lastError', ['codec (x)'])]), DiagVerdict.codec);
    expect(verdictOf([f(DiagLevel.error, 'diag.drm'), f(DiagLevel.error, 'diag.timeout')]), DiagVerdict.drm,
        reason: 'la DRM l\'emporte');
    expect(verdictOf([f(DiagLevel.ok, 'diag.ts'), f(DiagLevel.info, 'diag.hwOn', ['vt'])]), DiagVerdict.none);
  });
}
