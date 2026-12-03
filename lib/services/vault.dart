import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pointycastle/export.dart';

import 'device_identity.dart' show SecretStore, SystemSecretStore;

/// Ou est la cle qui chiffre les identifiants IPTV.
enum VaultState {
  /// Cle dans le stockage securise du systeme (Trousseau, Keystore, DPAPI,
  /// libsecret). Les identifiants sont proteges.
  secure,

  /// Stockage securise indisponible, mais une ancienne cle existe dans un
  /// fichier prive (versions precedentes) : les identifiants restent lisibles
  /// mais NE SONT PAS proteges par le systeme. Aucune nouvelle cle n'est
  /// jamais creee dans un fichier.
  legacyFile,

  /// Stockage securise indisponible et aucune cle : rien n'est memorise.
  /// Les identifiants ne vivent qu'en memoire pour la session.
  unavailable,
}

/// Le coffre n'a pas de cle : ne rien enregistrer.
class VaultUnavailable implements Exception {
  @override
  String toString() => 'vault_unavailable';
}

/// Donnees chiffrees avec une cle qui n'existe plus (trousseau remis a zero,
/// restauration sur un autre appareil) : illisibles, mais jamais effacees
/// automatiquement.
class VaultKeyLost implements Exception {
  @override
  String toString() => 'vault_key_lost';
}

/// Coffre-fort pour les identifiants (sources Xtream et M3U, relais).
/// Chiffrement AES-256-GCM ; la cle est dans le stockage securise du systeme.
class Vault {
  Vault._();

  static const _prefix = 'v1:';
  static const _keyName = 'canalix_vault_key';
  static Uint8List? _key;
  static VaultState state = VaultState.unavailable;

  /// Erreur du stockage securise (affichee dans les reglages).
  static String? error;

  /// Vrai seulement si la cle est protegee par le systeme.
  static bool get hardwareBacked => state == VaultState.secure;

  /// Les identifiants peuvent-ils etre enregistres ?
  static bool get canPersist => _key != null;

  static Future<void> init({SecretStore? store, Directory? dir}) async {
    if (_key != null) return;
    final storage = store ?? const SystemSecretStore();
    File? legacy;
    try {
      final d = dir ?? await getApplicationSupportDirectory();
      legacy = File('${d.path}${Platform.pathSeparator}vault.key');
    } catch (_) {}
    Uint8List? fileKey;
    try {
      if (legacy != null && await legacy.exists()) {
        final k = base64Decode((await legacy.readAsString()).trim());
        if (k.length == 32) fileKey = Uint8List.fromList(k);
      }
    } catch (_) {}

    try {
      final stored = await storage.read(_keyName);
      if (stored != null) {
        _key = base64Decode(stored);
        state = VaultState.secure;
        // Ancien fichier : efface seulement s'il contient la meme cle
        // (sinon il peut encore servir a relire d'anciennes donnees).
        if (fileKey != null && listEquals(fileKey, _key)) await _delete(legacy);
        return;
      }
      // Migration : l'ancienne cle du fichier passe dans le stockage
      // securise ; le fichier n'est efface qu'apres relecture reussie.
      final k = fileKey ?? _random(32);
      await storage.write(_keyName, base64Encode(k));
      final back = await storage.read(_keyName);
      if (back == null || !listEquals(base64Decode(back), k)) {
        throw StateError('cle non conservee par le stockage securise');
      }
      _key = k;
      state = VaultState.secure;
      if (fileKey != null) await _delete(legacy);
      return;
    } catch (e) {
      error = '$e';
      debugPrint('Stockage securise indisponible pour le coffre.');
    }
    // Stockage securise en panne : jamais de nouvelle cle dans un fichier.
    if (fileKey != null) {
      _key = fileKey;
      state = VaultState.legacyFile;
    } else {
      _key = null;
      state = VaultState.unavailable;
    }
  }

  static Future<void> _delete(File? f) async {
    try {
      if (f != null && await f.exists()) await f.delete();
    } catch (_) {}
  }

  /// Pour les tests.
  @visibleForTesting
  static void reset() {
    _key = null;
    state = VaultState.unavailable;
    error = null;
  }

  @visibleForTesting
  static void useKey(Uint8List key) {
    _key = key;
    state = VaultState.secure;
  }

  static bool isEncrypted(String s) => s.startsWith(_prefix);

  /// Chiffre. Sans cle : VaultUnavailable (l'appelant n'enregistre rien ;
  /// jamais d'ecriture en clair).
  static String encrypt(String plain) {
    final key = _key;
    if (key == null) throw VaultUnavailable();
    final nonce = _random(12);
    final c = GCMBlockCipher(AESEngine())
      ..init(true, AEADParameters(KeyParameter(key), 128, nonce, Uint8List(0)));
    final out = c.process(Uint8List.fromList(utf8.encode(plain)));
    return _prefix + base64Encode(Uint8List.fromList([...nonce, ...out]));
  }

  /// Chiffre puis verifie qu'on sait relire (avant de remplacer d'anciennes
  /// donnees).
  static String encryptVerified(String plain) {
    final enc = encrypt(plain);
    if (decrypt(enc) != plain) throw StateError('verification du chiffrement');
    return enc;
  }

  /// Dechiffre. Un texte non chiffre (ancienne version) est renvoye tel quel.
  /// Cle absente : VaultUnavailable. Mauvaise cle : VaultKeyLost.
  static String decrypt(String data) {
    if (!isEncrypted(data)) return data;
    final key = _key;
    if (key == null) throw VaultUnavailable();
    try {
      final raw = base64Decode(data.substring(_prefix.length));
      final c = GCMBlockCipher(AESEngine())
        ..init(false, AEADParameters(KeyParameter(key), 128, raw.sublist(0, 12), Uint8List(0)));
      return utf8.decode(c.process(raw.sublist(12)));
    } catch (_) {
      throw VaultKeyLost();
    }
  }

  static Uint8List _random(int n) {
    final r = Random.secure();
    return Uint8List.fromList(List.generate(n, (_) => r.nextInt(256)));
  }
}
