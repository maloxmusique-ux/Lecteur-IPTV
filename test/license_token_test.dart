import 'package:flutter_test/flutter_test.dart';
import 'package:streamflow/services/license_token.dart';

// Licence signee par le vrai code du serveur (supabase/functions/_shared/
// security.ts) avec la cle de TEST LICENSE_ED25519_PRIVATE_KEY=AQIDBA...HyA (graine 1..32) : verifie que l'app et le serveur
// s'entendent sur le format et la signature.
const token =
    'eyJkIjoiMDI6QUI6Q0Q6RUY6MDE6MjMiLCJzIjoiYWN0aXZlIiwicCI6InllYXJseSIsImUiOiIyMDI3LTEyLTAxVDAwOjAwOjAwLjAwMFoiLCJ0IjoiMjAyNi0xMS0wOFQwMDowMDowMC4wMDBaIiwiciI6ZmFsc2UsImlhdCI6MTc2NDU0NzIwMDAwMCwiayI6ImI3ZDg4MzMwIn0.jA_E1BPvZ0KLlispOwTMkbP4Io0yGK7wcmHobPShMlV2FDpcRfjz-aaovEbJpXSQdJXCFSvD_v_h4Z3mr_bGDg';
const pub = 'ebVWLo_mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ';
const device = '02:AB:CD:EF:01:23';

void main() {
  test('licence du serveur acceptee et lue', () async {
    final t = await LicenseToken.verify(token, [pub], device);
    expect(t, isNotNull);
    expect(t!.status, 'active');
    expect(t.plan, 'yearly');
    expect(t.expiresAt, DateTime.utc(2027, 12, 1));
    expect(t.issuedAt.millisecondsSinceEpoch, 1764547200000);
  });

  test('licence d\'un autre appareil refusee', () async {
    expect(await LicenseToken.verify(token, [pub], '02:00:00:00:00:01'), isNull);
  });

  test('contenu modifie refuse', () async {
    final parts = token.split('.');
    final body = parts[0].replaceFirst('YWN0aXZl', 'ZXhwaXJl'); // active -> expire
    expect(await LicenseToken.verify('$body.${parts[1]}', [pub], device), isNull);
  });

  test('autre cle publique refusee, cle vide refusee', () async {
    expect(await LicenseToken.verify(token, ['AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'], device), isNull);
    expect(await LicenseToken.verify(token, const [], device), isNull);
    expect(await LicenseToken.verify('pas-un-jeton', [pub], device), isNull);
  });

  test('horloge protegee : reculer l\'heure ne rajeunit pas', () {
    final c = TrustedClock(DateTime.utc(2026, 12, 1));
    expect(c.now(DateTime.utc(2026, 11, 1)), DateTime.utc(2026, 12, 1));
    expect(c.rolledBack(DateTime.utc(2026, 11, 1)), isTrue);
    expect(c.rolledBack(DateTime.utc(2026, 12, 1, 0, 30)), isFalse);
    c.sawServer(DateTime.utc(2026, 12, 5));
    expect(c.now(DateTime.utc(2026, 12, 2)), DateTime.utc(2026, 12, 5));
    expect(c.now(DateTime.utc(2026, 12, 6)), DateTime.utc(2026, 12, 6));
  });
}
