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
}
