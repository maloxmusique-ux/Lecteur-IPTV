import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:streamflow/services/device_identity.dart';

/// Faux trousseau (en memoire), ou en panne.
class FakeStore implements SecretStore {
  final Map<String, String> data = {};
  bool broken = false;
  bool dropsWrites = false;
  @override
  Future<String?> read(String key) async {
    if (broken) throw Exception('trousseau verrouille');
    return data[key];
  }

  @override
  Future<void> write(String key, String value) async {
    if (broken) throw Exception('trousseau verrouille');
    if (!dropsWrites) data[key] = value;
  }
}

void main() {
  late Directory tmp;
  setUp(() async => tmp = await Directory.systemTemp.createTemp('cx_id'));
  tearDown(() => tmp.delete(recursive: true));

  Future<SharedPreferences> prefs([Map<String, Object> v = const {}]) async {
    SharedPreferences.setMockInitialValues(v);
    return SharedPreferences.getInstance();
  }

  test('premier lancement : identite creee dans le trousseau, rien en clair', () async {
    final p = await prefs();
    final s = FakeStore();
    final st = DeviceIdentityStore(secure: s, prefs: p, legacyFile: File('${tmp.path}/device.json'));
    final id = await st.load();
    expect(st.storage, IdentityStorage.secure);
    expect(s.data.values.single, contains(id.secret));
    expect(p.getString('license_secret'), isNull);
    expect(File('${tmp.path}/device.json').existsSync(), isFalse);
    expect(int.parse(id.mac.substring(0, 2), radix: 16) & 2, 2, reason: 'adresse locale');
  });

  test('migration : ancienne identite en clair reprise telle quelle, puis effacee', () async {
    final f = File('${tmp.path}/device.json')
      ..writeAsStringSync(jsonEncode({'mac': '02:AA:BB:CC:DD:EE', 'secret': 'ancien-secret-1234567890'}));
    final p = await prefs({'license_mac': '02:AA:BB:CC:DD:EE', 'license_secret': 'ancien-secret-1234567890'});
    final s = FakeStore();
    final id = await DeviceIdentityStore(secure: s, prefs: p, legacyFile: f).load();
    expect(id.mac, '02:AA:BB:CC:DD:EE', reason: 'meme identifiant : la licence est gardee');
    expect(id.secret, 'ancien-secret-1234567890');
    expect(p.getString('license_secret'), isNull);
    expect(f.existsSync(), isFalse);
    expect(s.data.values.single, contains('ancien-secret-1234567890'));
  });

  test('migration depuis les preferences seules (sans fichier)', () async {
    final p = await prefs({'license_mac': '02:11:22:33:44:55', 'license_secret': 'pref-secret-1234567890'});
    final id = await DeviceIdentityStore(secure: FakeStore(), prefs: p).load();
    expect(id.mac, '02:11:22:33:44:55');
    expect(p.getString('license_secret'), isNull);
  });

  test('restauration : relancer l\'app redonne la meme identite', () async {
    final s = FakeStore();
    final a = await DeviceIdentityStore(secure: s, prefs: await prefs()).load();
    final b = await DeviceIdentityStore(secure: s, prefs: await prefs()).load();
    expect(b.mac, a.mac);
    expect(b.secret, a.secret);
  });

  test('clonage : copier les preferences et fichiers ne copie pas le secret', () async {
    final s = FakeStore();
    final p = await prefs();
    final original = await DeviceIdentityStore(secure: s, prefs: p).load();
    // Un autre appareil recoit une copie des preferences (sauvegarde, copie
    // de dossier) mais pas le trousseau de l'appareil d'origine.
    final copie = await prefs({for (final k in p.getKeys()) k: p.get(k)!});
    final clone = await DeviceIdentityStore(secure: FakeStore(), prefs: copie).load();
    expect(clone.secret, isNot(original.secret));
    expect(clone.mac, isNot(original.mac),
        reason: 'sans le secret, l\'identifiant copie n\'est pas repris');
  });

  test('trousseau en panne : jamais d\'ecriture en clair, erreur signalee', () async {
    final p = await prefs();
    final s = FakeStore()..broken = true;
    final st = DeviceIdentityStore(secure: s, prefs: p, legacyFile: File('${tmp.path}/device.json'));
    final id = await st.load();
    expect(st.storage, IdentityStorage.memoryOnly);
    expect(st.error, isNotNull);
    expect(p.getString('license_secret'), isNull);
    expect(File('${tmp.path}/device.json').existsSync(), isFalse);
    expect(id.secret.length, greaterThanOrEqualTo(16));
  });

  test('trousseau en panne avec une ancienne identite : gardee (pas de deconnexion), signalee', () async {
    final p = await prefs({'license_mac': '02:AA:BB:CC:DD:EE', 'license_secret': 'ancien-secret-1234567890'});
    final st = DeviceIdentityStore(secure: FakeStore()..broken = true, prefs: p);
    final id = await st.load();
    expect(id.mac, '02:AA:BB:CC:DD:EE');
    expect(st.storage, IdentityStorage.memoryOnly);
  });

  test('trousseau qui « oublie » les ecritures : detecte, pas de faux succes', () async {
    final p = await prefs();
    final st = DeviceIdentityStore(secure: FakeStore()..dropsWrites = true, prefs: p);
    await st.load();
    expect(st.storage, IdentityStorage.memoryOnly);
    expect(p.getString('license_secret'), isNull);
  });
}
