import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';

/// Indice d'installation : empreinte (SHA-256, jamais la valeur brute) d'un
/// identifiant que le systeme garde apres une reinstallation de l'app. Le
/// serveur s'en sert seulement pour ne pas redonner l'essai gratuit.
///
///  * Android 8+ : ANDROID_ID (propre a l'app et a l'utilisateur ; change
///    apres une remise a zero de l'appareil) ;
///  * Windows : MachineGuid (change si Windows est reinstalle) ;
///  * Mac : UUID materiel (IOPlatformUUID) ;
///  * iPhone, iPad : aucun (le Trousseau garde deja l'identite apres une
///    desinstallation) ;
///  * autres : aucun.
/// Ce n'est pas une preuve : un appareil modifie peut le changer.
class InstallHint {
  static const _channel = MethodChannel('streamflow/device');
  static String? _cached;
  static bool _done = false;

  static String hash(String raw) =>
      sha256.convert(utf8.encode('canalix-hint:${raw.trim().toLowerCase()}')).toString();

  static Future<String?> get() async {
    if (_done) return _cached;
    _done = true;
    try {
      String? raw;
      if (Platform.isAndroid) {
        raw = await _channel.invokeMethod<String>('installId');
      } else if (Platform.isWindows) {
        final r = await Process.run('reg', [
          'query', r'HKLM\SOFTWARE\Microsoft\Cryptography', '/v', 'MachineGuid',
        ]).timeout(const Duration(seconds: 3));
        raw = RegExp(r'MachineGuid\s+REG_SZ\s+(\S+)').firstMatch('${r.stdout}')?.group(1);
      } else if (Platform.isMacOS) {
        final r = await Process.run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
            .timeout(const Duration(seconds: 3));
        raw = RegExp(r'"IOPlatformUUID" = "([^"]+)"').firstMatch('${r.stdout}')?.group(1);
      }
      // Valeurs connues pour etre identiques sur beaucoup d'appareils : ignorees.
      if (raw == null || raw.length < 8 || raw == '9774d56d682e549c') return null;
      return _cached = hash(raw);
    } catch (_) {
      return null;
    }
  }
}
