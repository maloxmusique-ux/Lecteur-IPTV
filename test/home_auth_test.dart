import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:streamflow/services/home_auth.dart';

void main() {
  test('reseau local seulement', () {
    for (final ok in ['127.0.0.1', '10.0.0.5', '172.16.1.1', '172.31.255.1', '192.168.1.20', '169.254.3.4', '::1', 'fd12::1', 'fe80::1', '::ffff:192.168.1.2']) {
      expect(HomeAuth.isLocal(InternetAddress(ok)), isTrue, reason: ok);
    }
    for (final no in ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2001:4860::8888', '::ffff:8.8.8.8']) {
      expect(HomeAuth.isLocal(InternetAddress(no)), isFalse, reason: no);
    }
  });

  test('jeton de fichier : bon fichier, bon code, pas expire', () {
    final now = DateTime(2026, 12, 3, 12);
    final t = HomeAuth.fileToken('123456', 'rec1', now: now);
    expect(HomeAuth.checkFileToken('123456', t, 'rec1', now: now), isTrue);
    expect(HomeAuth.checkFileToken('123456', t, 'rec2', now: now), isFalse, reason: 'autre fichier');
    expect(HomeAuth.checkFileToken('654321', t, 'rec1', now: now), isFalse, reason: 'code change');
    expect(HomeAuth.checkFileToken('123456', t, 'rec1', now: now.add(const Duration(hours: 7))), isFalse,
        reason: 'expire');
    final parts = t.split('.');
    expect(HomeAuth.checkFileToken('123456', '${parts[0]}x.${parts[1]}', 'rec1', now: now), isFalse);
    expect(HomeAuth.checkFileToken('123456', null, 'rec1'), isFalse);
    expect(HomeAuth.checkFileToken('', t, 'rec1'), isFalse);
  });

  group('PairingGuard (V3.2, blocage par adresse)', () {
    test('10 codes faux bloquent CETTE adresse 10 min, pas les autres', () {
      var now = DateTime(2026, 12, 3, 10);
      final g = PairingGuard(clock: () => now);
      for (var i = 0; i < 9; i++) {
        expect(g.check('192.168.1.50', '000000', '123456'), 'code');
      }
      expect(g.check('192.168.1.50', '000000', '123456'), 'locked');
      expect(g.check('192.168.1.50', '123456', '123456'), 'locked', reason: 'meme le bon code attend');
      expect(g.check('192.168.1.20', '123456', '123456'), 'ok', reason: 'une autre tele continue');
      now = now.add(const Duration(minutes: 11));
      expect(g.check('192.168.1.50', '123456', '123456'), 'ok');
    });

    test('plafond global : beaucoup d\'adresses => seules les adresses jumelees passent', () {
      final now = DateTime(2026, 12, 3, 10);
      final g = PairingGuard(clock: () => now);
      expect(g.check('192.168.1.20', '123456', '123456'), 'ok');
      for (var i = 0; i < 50; i++) {
        g.check('fd00::${i + 1}', '000000', '123456');
      }
      expect(g.check('fd00::999', '123456', '123456'), 'locked');
      expect(g.check('192.168.1.20', '123456', '123456'), 'ok');
    });

    test('code vide (non configure) : jamais accepte', () {
      final g = PairingGuard();
      expect(g.check('10.0.0.2', '', ''), 'code');
    });

    test('nouveau code : les adresses jumelees ne sont plus de confiance', () {
      final now = DateTime(2026, 12, 3, 10);
      final g = PairingGuard(clock: () => now);
      g.check('10.0.0.2', '111111', '111111');
      for (var i = 0; i < 50; i++) {
        g.check('fd00::${i + 1}', '0', '111111');
      }
      g.reset();
      expect(g.check('10.0.0.2', '222222', '222222'), 'ok');
    });
  });
}
