// Tests V3.2 du coffre des identifiants : migration, panne du trousseau,
// cle perdue, dechiffrement, sauvegardes.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:streamflow/services/backup.dart';
import 'package:streamflow/services/credential_store.dart';
import 'package:streamflow/services/device_identity.dart' show SecretStore;
import 'package:streamflow/services/vault.dart';

class MemStore implements SecretStore {
  final Map<String, String> m = {};
  bool failRead = false, failWrite = false, dropWrites = false;
  @override
  Future<String?> read(String key) async {
    if (failRead) throw Exception('trousseau verrouille');
    return m[key];
  }

  @override
  Future<void> write(String key, String value) async {
    if (failWrite) throw Exception('trousseau indisponible');
    if (!dropWrites) m[key] = value;
  }
}

const sourcesJson = '[{"id":"a","name":"Maison","kind":"xtream","url":"http://h","username":"marc","password":"s3cret"}]';

void main() {
  late Directory dir;
  setUp(() async {
    Vault.reset();
    dir = await Directory.systemTemp.createTemp('vault');
    SharedPreferences.setMockInitialValues({});
  });
  tearDown(() => dir.delete(recursive: true));

  File keyFile() => File('${dir.path}${Platform.pathSeparator}vault.key');

  test('cle neuve : creee dans le stockage securise, jamais dans un fichier', () async {
    final s = MemStore();
    await Vault.init(store: s, dir: dir);
    expect(Vault.state, VaultState.secure);
    expect(s.m.containsKey('canalix_vault_key'), isTrue);
    expect(await keyFile().exists(), isFalse);
  });

  test('trousseau en panne et aucun fichier : aucune cle, rien n\'est cree', () async {
    final s = MemStore()..failRead = true..failWrite = true;
    await Vault.init(store: s, dir: dir);
    expect(Vault.state, VaultState.unavailable);
    expect(Vault.canPersist, isFalse);
    expect(Vault.hardwareBacked, isFalse);
    expect(await keyFile().exists(), isFalse);
    expect(() => Vault.encrypt('x'), throwsA(isA<VaultUnavailable>()));
  });

  test('trousseau qui accepte mais ne garde pas : traite comme indisponible', () async {
    final s = MemStore()..dropWrites = true;
    await Vault.init(store: s, dir: dir);
    expect(Vault.state, VaultState.unavailable);
    expect(await keyFile().exists(), isFalse);
  });

  test('migration : la cle du fichier passe au trousseau, fichier efface apres verification', () async {
    final key = Uint8List.fromList(List.generate(32, (i) => i));
    await keyFile().writeAsString(base64Encode(key));
    Vault.useKey(key);
    final enc = Vault.encrypt(sourcesJson);
    Vault.reset();

    final s = MemStore();
    await Vault.init(store: s, dir: dir);
    expect(Vault.state, VaultState.secure);
    expect(base64Decode(s.m['canalix_vault_key']!), key);
    expect(await keyFile().exists(), isFalse);
    expect(Vault.decrypt(enc), sourcesJson); // anciennes donnees toujours lisibles
  });

  test('migration impossible (trousseau en panne) : fichier garde, etat non protege', () async {
    final key = Uint8List.fromList(List.generate(32, (i) => 255 - i));
    await keyFile().writeAsString(base64Encode(key));
    final s = MemStore()..failWrite = true..failRead = true;
    await Vault.init(store: s, dir: dir);
    expect(Vault.state, VaultState.legacyFile);
    expect(Vault.hardwareBacked, isFalse);
    expect(await keyFile().exists(), isTrue);
  });

  test('migration non verifiee (relecture differente) : fichier garde', () async {
    final key = Uint8List.fromList(List.filled(32, 3));
    await keyFile().writeAsString(base64Encode(key));
    final s = MemStore()..dropWrites = true;
    await Vault.init(store: s, dir: dir);
    expect(Vault.state, VaultState.legacyFile);
    expect(await keyFile().exists(), isTrue);
  });

  test('fichier different de la cle du trousseau : garde (peut encore servir)', () async {
    await keyFile().writeAsString(base64Encode(List.filled(32, 1)));
    final s = MemStore()..m['canalix_vault_key'] = base64Encode(List.filled(32, 2));
    await Vault.init(store: s, dir: dir);
    expect(Vault.state, VaultState.secure);
    expect(await keyFile().exists(), isTrue);
  });

  test('dechiffrement : mauvaise cle = VaultKeyLost, sans cle = VaultUnavailable', () {
    Vault.useKey(Uint8List.fromList(List.filled(32, 7)));
    final enc = Vault.encrypt(sourcesJson);
    expect(enc.contains('s3cret'), isFalse);
    expect(Vault.decrypt(enc), sourcesJson);
    Vault.useKey(Uint8List.fromList(List.filled(32, 8)));
    expect(() => Vault.decrypt(enc), throwsA(isA<VaultKeyLost>()));
    Vault.reset();
    expect(() => Vault.decrypt(enc), throwsA(isA<VaultUnavailable>()));
    expect(Vault.decrypt('[]'), '[]'); // ancien format en clair
  });

  group('CredentialStore', () {
    test('ancien texte en clair : chiffre et verifie avant remplacement', () async {
      SharedPreferences.setMockInitialValues({'sources': sourcesJson});
      final p = await SharedPreferences.getInstance();
      Vault.useKey(Uint8List.fromList(List.filled(32, 5)));
      final r = await CredentialStore(p, 'sources').load();
      expect(r.plain, sourcesJson);
      expect(r.status, CredentialStatus.ok);
      expect(Vault.isEncrypted(p.getString('sources')!), isTrue);
      expect(p.getString('sources')!.contains('s3cret'), isFalse);
    });

    test('ancien texte en clair sans stockage securise : laisse tel quel, signale', () async {
      SharedPreferences.setMockInitialValues({'sources': sourcesJson});
      final p = await SharedPreferences.getInstance();
      final r = await CredentialStore(p, 'sources').load();
      expect(r.plain, sourcesJson);
      expect(r.status, CredentialStatus.plainLegacy);
      expect(p.getString('sources'), sourcesJson); // rien efface
    });

    test('sans stockage securise : jamais d\'ecriture en clair', () async {
      final p = await SharedPreferences.getInstance();
      final st = CredentialStore(p, 'sources');
      expect(await st.save(sourcesJson), isFalse);
      expect(p.getString('sources'), isNull);
    });

    test('cle perdue : donnees mises de cote, jamais ecrasees, recuperables', () async {
      final oldKey = Uint8List.fromList(List.filled(32, 9));
      Vault.useKey(oldKey);
      final enc = Vault.encrypt(sourcesJson);
      SharedPreferences.setMockInitialValues({'sources': enc});
      final p = await SharedPreferences.getInstance();

      Vault.useKey(Uint8List.fromList(List.filled(32, 10))); // nouvelle cle
      final st = CredentialStore(p, 'sources');
      final r = await st.load();
      expect(r.plain, isNull);
      expect(r.status, CredentialStatus.unreadable);
      expect(p.getString('sources_unreadable'), enc);

      // L'utilisateur ajoute une liste : les anciennes donnees restent.
      expect(await st.save('[]'), isTrue);
      expect(p.getString('sources_unreadable'), enc);
      expect((await st.load()).status, CredentialStatus.unreadable);
      expect(st.tryRecover(), isNull);

      // La cle revient : recuperation.
      Vault.useKey(oldKey);
      expect(st.tryRecover(), sourcesJson);
      await st.discardLost();
      expect(p.getString('sources_unreadable'), isNull);
    });

    test('trousseau momentanement verrouille : rien n\'est ecrase, retour normal ensuite', () async {
      final key = Uint8List.fromList(List.filled(32, 11));
      Vault.useKey(key);
      final enc = Vault.encrypt(sourcesJson);
      SharedPreferences.setMockInitialValues({'sources': enc});
      final p = await SharedPreferences.getInstance();
      Vault.reset(); // pas de cle cette fois
      final st = CredentialStore(p, 'sources');
      expect((await st.load()).status, CredentialStatus.unreadable);
      expect(await st.save('[]'), isFalse);
      expect(p.getString('sources'), enc);
      Vault.useKey(key); // lancement suivant
      final r = await st.load();
      expect(r.plain, sourcesJson);
      expect(r.status, CredentialStatus.ok);
      expect(p.getString('sources_unreadable'), isNull);
    });

    test('choix de ne pas memoriser : rien n\'est enregistre', () async {
      SharedPreferences.setMockInitialValues({CredentialStore.noPersistKey: true});
      final p = await SharedPreferences.getInstance();
      Vault.useKey(Uint8List.fromList(List.filled(32, 12)));
      final st = CredentialStore(p, 'sources');
      expect(st.willPersist, isFalse);
      expect(await st.save(sourcesJson), isFalse);
      expect(p.getString('sources'), isNull);
    });
  });

  group('Sauvegarde', () {
    test('export dechiffre, restauration chiffree avec la cle de l\'appareil', () async {
      Vault.useKey(Uint8List.fromList(List.filled(32, 13)));
      SharedPreferences.setMockInitialValues({
        'sources': Vault.encrypt(sourcesJson),
        'sources_unreadable': 'v1:xxxx',
        'license_token': 'ne-pas-copier',
        'theme': 'dark',
      });
      final bytes = await Backup.export();
      final text = utf8.decode(bytes);
      expect(text.contains('sources_unreadable'), isFalse);
      expect(text.contains('license_token'), isFalse);

      Vault.useKey(Uint8List.fromList(List.filled(32, 14))); // autre appareil
      SharedPreferences.setMockInitialValues({});
      expect(await Backup.restore(bytes), isTrue);
      final p = await SharedPreferences.getInstance();
      expect(Vault.decrypt(p.getString('sources')!), sourcesJson);
      expect(p.getString('theme'), 'dark');
    });

    test('restauration sans stockage securise : identifiants non ecrits, anciens gardes', () async {
      Vault.useKey(Uint8List.fromList(List.filled(32, 15)));
      SharedPreferences.setMockInitialValues({'sources': Vault.encrypt(sourcesJson)});
      final bytes = await Backup.export();
      Vault.reset();
      SharedPreferences.setMockInitialValues({'sources': 'v1:ancien', 'theme': 'light'});
      expect(await Backup.restore(bytes), isFalse);
      final p = await SharedPreferences.getInstance();
      expect(p.getString('sources'), 'v1:ancien');
      expect(p.getString('theme'), isNull);
    });
  });
}
