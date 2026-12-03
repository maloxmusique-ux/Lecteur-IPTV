import 'dart:convert';
import 'dart:typed_data';

import 'package:shared_preferences/shared_preferences.dart';

import 'vault.dart';

/// Sauvegarde et restauration de toutes les donnees de l'application :
/// sources, reglages, profils, favoris, reprise, rappels, enregistrements.
class Backup {
  Backup._();

  static const _magic = 'Canalix-backup';

  /// Ancien format (avant le changement de nom), toujours accepte.
  static const _oldMagic = 'StreamFlow-backup';

  static Future<Uint8List> export() async {
    final prefs = await SharedPreferences.getInstance();
    final data = <String, dynamic>{};
    for (final k in prefs.getKeys()) {
      // La licence est liee a l'appareil : jamais copiee ailleurs.
      if (k.startsWith('license_')) continue;
      final v = prefs.get(k);
      if (v is bool) {
        data[k] = {'b': v};
      } else if (v is int) {
        data[k] = {'i': v};
      } else if (v is double) {
        data[k] = {'d': v};
      } else if (v is String) {
        // Donnees illisibles mises de cote : jamais exportees.
        if (k.endsWith('_unreadable')) continue;
        // Les identifiants sont dechiffres pour pouvoir etre restaures
        // sur un autre appareil (qui a une autre cle). Illisibles : omis.
        if (secretKeys.contains(k)) {
          try {
            data[k] = {'s': Vault.decrypt(v)};
          } catch (_) {}
          continue;
        }
        data[k] = {'s': v};
      } else if (v is List) {
        data[k] = {'l': v.map((e) => '$e').toList()};
      }
    }
    final json = const JsonEncoder.withIndent(' ').convert({
      'format': _magic,
      'version': 1,
      'date': DateTime.now().toIso8601String(),
      'prefs': data,
    });
    return Uint8List.fromList(utf8.encode(json));
  }

  /// Cles qui contiennent des identifiants (chiffrees sur l'appareil).
  static const secretKeys = {'sources', 'proxy_v1'};

  /// Restaure une sauvegarde. Leve une exception si le fichier est invalide.
  /// Renvoie faux si les identifiants n'ont pas pu etre enregistres
  /// (stockage securise indisponible) : ils ne sont jamais ecrits en clair,
  /// et ceux deja presents sur l'appareil sont alors gardes.
  static Future<bool> restore(Uint8List bytes) async {
    final j = jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>;
    if (j['format'] != _magic && j['format'] != _oldMagic) throw const FormatException('format');
    final data = j['prefs'] as Map<String, dynamic>;
    final prefs = await SharedPreferences.getInstance();
    // Chiffre d'abord les identifiants de la sauvegarde (et verifie) :
    // rien n'est efface si cette etape echoue.
    final canWrite = Vault.canPersist && !(prefs.getBool('vault_no_persist') ?? false);
    final secrets = <String, String>{};
    var credentialsSaved = true;
    for (final k in secretKeys) {
      final v = data[k];
      if (v is! Map || v['s'] is! String) continue;
      final str = v['s'] as String;
      if (Vault.isEncrypted(str)) {
        // Ancien format (chiffre avec la cle d'un autre appareil) : garde
        // tel quel, il sera mis de cote s'il est illisible.
        secrets[k] = str;
      } else if (canWrite) {
        secrets[k] = Vault.encryptVerified(str);
      } else {
        credentialsSaved = false;
      }
    }
    for (final k in prefs.getKeys().toList()) {
      if (k.startsWith('license_') || k.endsWith('_unreadable')) continue;
      // Identifiants actuels gardes si la sauvegarde ne peut pas les remplacer.
      if (secretKeys.contains(k) && !secrets.containsKey(k)) continue;
      await prefs.remove(k);
    }
    for (final e in data.entries) {
      if (e.key.startsWith('license_')) continue;
      final v = e.value as Map<String, dynamic>;
      if (v.containsKey('b')) await prefs.setBool(e.key, v['b'] as bool);
      if (v.containsKey('i')) await prefs.setInt(e.key, v['i'] as int);
      if (v.containsKey('d')) {
        await prefs.setDouble(e.key, (v['d'] as num).toDouble());
      }
      if (v.containsKey('s')) {
        if (secretKeys.contains(e.key)) {
          final enc = secrets[e.key];
          if (enc != null) await prefs.setString(e.key, enc);
        } else if (!e.key.endsWith('_unreadable')) {
          await prefs.setString(e.key, v['s'] as String);
        }
      }
      if (v.containsKey('l')) {
        await prefs.setStringList(e.key, List<String>.from(v['l'] as List));
      }
    }
    return credentialsSaved;
  }

  static String fileName() {
    final d = DateTime.now();
    String two(int v) => v.toString().padLeft(2, '0');
    return 'Canalix-sauvegarde-${d.year}-${two(d.month)}-${two(d.day)}.json';
  }
}
