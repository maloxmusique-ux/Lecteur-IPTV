import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Identite de l'appareil aupres du serveur de licences : un identifiant
/// public (format d'adresse MAC « locale », jamais celle d'un materiel) et un
/// secret que seul cet appareil connait.
///
/// Le secret est range dans le stockage securise du systeme :
///  * iPhone, iPad : Trousseau, « cet appareil seulement » (pas copie dans
///    les sauvegardes iCloud vers un autre appareil ; garde apres une
///    desinstallation, donc pas de nouvel essai en reinstallant) ;
///  * Mac : Trousseau (sans partage de trousseau, aucun droit a ajouter) ;
///  * Android : chiffre avec une cle du Keystore ; efface a la
///    desinstallation (limite documentee) ;
///  * Windows : protection des donnees Windows (DPAPI) ;
///  * Linux : libsecret.
///
/// Ce n'est PAS une protection absolue : sur un appareil deverrouille,
/// « rooté » ou « jailbreaké », un logiciel peut lire le secret. Le serveur
/// limite donc aussi les essais et les transferts.
class DeviceIdentity {
  final String mac;
  final String secret;
  const DeviceIdentity(this.mac, this.secret);
}

/// Etat du stockage du secret.
enum IdentityStorage {
  /// Secret dans le stockage securise du systeme.
  secure,

  /// Stockage securise indisponible : le secret n'existe qu'en memoire pour
  /// cette session (rien n'est ecrit en clair). L'app le signale.
  memoryOnly,
}

/// Acces au stockage securise (remplacable dans les tests).
abstract class SecretStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
}

class SystemSecretStore implements SecretStore {
  const SystemSecretStore();

  static const _storage = FlutterSecureStorage(
    iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
    mOptions: MacOsOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
      usesDataProtectionKeychain: false,
    ),
  );

  @override
  Future<String?> read(String key) => _storage.read(key: key);

  @override
  Future<void> write(String key, String value) => _storage.write(key: key, value: value);
}

class DeviceIdentityStore {
  static const secureKey = 'canalix_device_identity_v1';

  final SecretStore secure;
  final SharedPreferences prefs;

  /// Ancien fichier en clair (versions 1.0 a V3) ; null si inaccessible.
  final File? legacyFile;

  IdentityStorage storage = IdentityStorage.secure;

  /// Derniere erreur du stockage securise (affichee dans l'app).
  String? error;

  DeviceIdentityStore({required this.secure, required this.prefs, this.legacyFile});

  static DeviceIdentity _parse(String raw) {
    final j = jsonDecode(raw) as Map<String, dynamic>;
    final mac = j['mac'] as String;
    final secret = j['secret'] as String;
    if (!RegExp(r'^[0-9A-F]{2}(:[0-9A-F]{2}){5}$').hasMatch(mac) || secret.length < 16) {
      throw const FormatException('identite invalide');
    }
    return DeviceIdentity(mac, secret);
  }

  static DeviceIdentity generate([Random? random]) {
    final r = random ?? Random.secure();
    final bytes = List<int>.generate(6, (_) => r.nextInt(256));
    bytes[0] = (bytes[0] & 0xFC) | 0x02; // adresse « locale », jamais un materiel
    final mac = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join(':').toUpperCase();
    return DeviceIdentity(mac, base64Url.encode(List<int>.generate(24, (_) => r.nextInt(256))));
  }

  /// Ancienne identite en clair (fichier device.json, puis preferences).
  Future<DeviceIdentity?> _legacy() async {
    try {
      final f = legacyFile;
      if (f != null && await f.exists()) {
        final id = _parse(await f.readAsString());
        return id;
      }
    } catch (_) {}
    final m = prefs.getString('license_mac');
    final s = prefs.getString('license_secret');
    if (m != null && s != null) {
      try {
        return _parse(jsonEncode({'mac': m, 'secret': s}));
      } catch (_) {}
    }
    return null;
  }

  /// Efface toute copie en clair du secret (l'identifiant public reste
  /// dans les preferences : il n'est pas secret).
  Future<void> _wipeLegacy(String mac) async {
    await prefs.remove('license_secret');
    await prefs.setString('license_mac', mac);
    try {
      final f = legacyFile;
      if (f != null && await f.exists()) await f.delete();
    } catch (_) {}
  }

  /// Charge l'identite : stockage securise, sinon migration de l'ancienne
  /// identite en clair (meme identifiant, l'utilisateur garde sa licence),
  /// sinon nouvelle identite. Jamais d'ecriture en clair.
  Future<DeviceIdentity> load() async {
    String? raw;
    try {
      raw = await secure.read(secureKey);
    } catch (e) {
      return _degraded(e);
    }
    if (raw != null) {
      try {
        final id = _parse(raw);
        storage = IdentityStorage.secure;
        await _wipeLegacy(id.mac); // restes d'une ancienne version
        return id;
      } catch (_) {
        // Contenu illisible : on continue comme s'il n'existait pas.
      }
    }
    final old = await _legacy();
    final id = old ?? generate();
    try {
      await secure.write(secureKey, jsonEncode({'mac': id.mac, 'secret': id.secret}));
      // Relecture : certains trousseaux semblent ecrire sans rien garder.
      final back = await secure.read(secureKey);
      if (back == null || _parse(back).secret != id.secret) {
        throw StateError('ecriture non conservee');
      }
    } catch (e) {
      return _degraded(e, keep: id);
    }
    storage = IdentityStorage.secure;
    await _wipeLegacy(id.mac);
    return id;
  }

  /// Stockage securise en panne : identite en memoire seulement, erreur
  /// signalee. Une ancienne identite en clair deja presente est utilisee
  /// telle quelle (pas de deconnexion) mais rien de nouveau n'est ecrit en clair.
  Future<DeviceIdentity> _degraded(Object e, {DeviceIdentity? keep}) async {
    storage = IdentityStorage.memoryOnly;
    error = '$e';
    debugPrint('Stockage securise indisponible : identite en memoire seulement.');
    return keep ?? await _legacy() ?? generate();
  }
}
