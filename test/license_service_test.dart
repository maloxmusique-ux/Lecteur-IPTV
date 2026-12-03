import 'dart:convert';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:streamflow/services/device_identity.dart';
import 'package:streamflow/services/license.dart';

/// Tests de securite des licences (version normale, PAS le mode test) :
/// cles absentes, signatures fausses, licences expirees, autre appareil,
/// reponses falsifiees, cache modifie, vieilles licences, horloge reculee,
/// rotation de cle.
const mac = '02:AB:CD:EF:01:23';
const secret = 'secret-de-test-0123456789';

String _b64(List<int> b) => base64Url.encode(b).replaceAll('=', '');

class Signer {
  final SimpleKeyPair pair;
  final String pub;
  Signer._(this.pair, this.pub);
  static Future<Signer> create() async {
    final pair = await Ed25519().newKeyPair();
    final pub = await pair.extractPublicKey();
    return Signer._(pair, _b64(pub.bytes));
  }

  Future<String> sign(Map<String, Object?> payload) async {
    final body = _b64(utf8.encode(jsonEncode(payload)));
    final sig = await Ed25519().sign(utf8.encode(body), keyPair: pair);
    return '$body.${_b64(sig.bytes)}';
  }
}

class MemStore implements SecretStore {
  final Map<String, String> data = {};
  @override
  Future<String?> read(String key) async => data[key];
  @override
  Future<void> write(String key, String value) async => data[key] = value;
}

int now() => DateTime.now().millisecondsSinceEpoch;
String iso(int ms) => DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true).toIso8601String();
const day = 86400000;

/// Faux serveur : renvoie [reply] (calcule a chaque appel).
MockClient server(Future<Map<String, Object?>> Function(Map<String, dynamic> req) reply,
    {List<String>? calls}) {
  return MockClient((r) async {
    final req = jsonDecode(r.body) as Map<String, dynamic>;
    calls?.add('${req['action']}');
    return http.Response(jsonEncode(await reply(req)), 200);
  });
}

Future<LicenseService> start(http.Client client, List<String> keys,
    {Map<String, Object> prefs = const {}}) async {
  SharedPreferences.setMockInitialValues({...prefs});
  final store = MemStore()
    ..data[DeviceIdentityStore.secureKey] = jsonEncode({'mac': mac, 'secret': secret});
  final l = LicenseService(
      client: client, pubKeys: keys, api: 'https://test/license', secretStore: store);
  await l.init();
  await l.refresh();
  return l;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Signer key;
  setUpAll(() async => key = await Signer.create());

  Map<String, Object?> payload(
          {String d = mac,
          String s = 'active',
          String? p = 'yearly',
          int? e,
          int? iat,
          bool r = false}) =>
      {
        'd': d,
        's': s,
        'p': p,
        'e': e == null ? null : iso(e),
        't': iso(now() - 30 * day),
        'r': r,
        'iat': iat ?? now(),
        'k': 'test',
      };

  test('cle publique absente : aucun acces, meme si le serveur dit « actif »', () async {
    final calls = <String>[];
    final l = await start(
        server((_) async => {'status': 'active', 'plan': 'lifetime'}, calls: calls), const []);
    expect(l.misconfigured, isTrue);
    expect(l.canPlay, isFalse);
    expect(l.error, 'build_config');
    expect(calls, isEmpty, reason: 'aucun appel inutile au serveur');
    l.dispose();
  });

  test('reponse du serveur sans signature : refusee', () async {
    final l = await start(
        server((_) async => {'status': 'active', 'plan': 'lifetime', 'expiresAt': null}),
        [key.pub]);
    expect(l.info.status, isNot(LicenseStatus.active));
    expect('${l.error}', contains('bad_signature'));
    l.dispose();
  });

  test('signature d\'une autre cle : refusee', () async {
    final other = await Signer.create();
    final l = await start(
        server((_) async => {'status': 'active', 'token': await other.sign(payload(e: now() + 30 * day))}),
        [key.pub]);
    expect(l.info.status, isNot(LicenseStatus.active));
    l.dispose();
  });

  test('licence d\'un autre appareil : refusee', () async {
    final l = await start(
        server((_) async => {'token': await key.sign(payload(d: '02:00:00:00:00:99', e: now() + 30 * day))}),
        [key.pub]);
    expect(l.info.status, isNot(LicenseStatus.active));
    l.dispose();
  });

  test('licence valide : active', () async {
    final l = await start(
        server((_) async => {'token': await key.sign(payload(e: now() + 30 * day))}), [key.pub]);
    expect(l.info.status, LicenseStatus.active);
    expect(l.canPlay, isTrue);
    l.dispose();
  });

  test('V3.2 appareil suspendu : etat signe expire + message ; le champ seul ne change rien', () async {
    final l = await start(
        server((_) async => {'token': await key.sign(payload(s: 'expired', e: now() + 30 * day)), 'suspended': true}),
        [key.pub]);
    expect(l.canPlay, isFalse);
    expect(l.info.suspended, isTrue);
    l.dispose();
    final l2 = await start(
        server((_) async => {'token': await key.sign(payload(e: now() + 30 * day)), 'suspended': true}), [key.pub]);
    expect(l2.canPlay, isTrue);
    expect(l2.info.suspended, isFalse);
    l2.dispose();
  });

  test('licence signee mais expiree : refusee', () async {
    final l = await start(
        server((_) async => {'token': await key.sign(payload(e: now() - day))}), [key.pub]);
    expect(l.info.status, LicenseStatus.expired);
    expect(l.canPlay, isFalse);
    l.dispose();
  });

  test('licence revoquee par le serveur : l\'acces s\'arrete', () async {
    var revoked = false;
    final l = await start(
        server((_) async => {
              'token': await key.sign(revoked
                  ? payload(s: 'expired', e: now() - 1000)
                  : payload(e: now() + 30 * day))
            }),
        [key.pub]);
    expect(l.canPlay, isTrue);
    revoked = true;
    await l.refresh();
    expect(l.canPlay, isFalse);
    l.dispose();
  });

  test('rejeu d\'une licence plus ancienne : refuse', () async {
    var old = false;
    final first = now();
    final l = await start(
        server((_) async => {
              'token': await key.sign(old
                  ? payload(e: now() + 365 * day, p: 'lifetime', iat: first - day)
                  : payload(s: 'expired', e: first - 1000, iat: first))
            }),
        [key.pub]);
    expect(l.canPlay, isFalse);
    old = true;
    await l.refresh();
    expect(l.canPlay, isFalse, reason: 'une vieille licence active ne remplace pas la recente');
    l.dispose();
  });

  test('cache modifie a la main : n\'accorde rien', () async {
    final cache = jsonEncode({
      'status': 'active',
      'plan': 'lifetime',
      'expiresAt': null,
      'autoRenew': true,
      'source': 'stripe',
      'trialEndsAt': iso(now() - day),
    });
    final l = await start(
        MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_cache': cache, 'license_first_run': now() - 30 * day});
    expect(l.info.status, isNot(LicenseStatus.active));
    expect(l.canPlay, isFalse);
    l.dispose();
  });

  test('renouvellement du cache ignore : pas de grace sans « r » signe', () async {
    final token = await key.sign(payload(e: now() - day, r: false));
    final cache = jsonEncode({'status': 'active', 'plan': 'yearly', 'autoRenew': true,
      'trialEndsAt': iso(now() - day), 'expiresAt': iso(now() - day)});
    final l = await start(MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_token': token, 'license_cache': cache});
    expect(l.canPlay, isFalse);
    l.dispose();
  });

  test('grace signee (r) : 3 jours apres la fin si le renouvellement est en cours', () async {
    final token = await key.sign(payload(e: now() - day, r: true));
    final l = await start(MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_token': token});
    expect(l.canPlay, isTrue);
    l.dispose();
  });

  test('vieille licence en cache (8 jours) hors ligne : demande Internet', () async {
    final token = await key.sign(payload(e: now() + 300 * day, iat: now() - 8 * day));
    final l = await start(MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_token': token, 'license_verified': now() + 100 * day});
    expect(l.canPlay, isFalse);
    expect(l.info.needsOnline, isTrue,
        reason: 'la date locale « license_verified » ne compte plus');
    l.dispose();
  });

  test('licence de 6 jours hors ligne : encore valide', () async {
    final token = await key.sign(payload(e: now() + 300 * day, iat: now() - 6 * day));
    final l = await start(MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_token': token});
    expect(l.canPlay, isTrue);
    l.dispose();
  });

  test('heure de l\'appareil reculee : demande Internet', () async {
    final token = await key.sign(payload(e: now() + 300 * day));
    final l = await start(MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_token': token, 'license_clock': now() + 10 * day});
    expect(l.canPlay, isFalse);
    expect(l.info.needsOnline, isTrue);
    l.dispose();
  });

  test('rotation : ancienne et nouvelle cle acceptees pendant la transition', () async {
    final next = await Signer.create();
    final l = await start(
        server((_) async => {'token': await next.sign(payload(e: now() + 30 * day))}),
        [key.pub, next.pub]);
    expect(l.canPlay, isTrue);
    l.dispose();
  });

  test('jamais verifie et hors ligne : essai local plafonne a 7 jours', () async {
    final fresh = await start(MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_first_run': now() - day});
    expect(fresh.info.status, LicenseStatus.trial);
    fresh.dispose();
    final old = await start(MockClient((_) async => throw Exception('hors ligne')), [key.pub],
        prefs: {'license_first_run': now() - 8 * day});
    expect(old.canPlay, isFalse);
    old.dispose();
  });
}
