import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';

/// Securite de l'enregistreur maison (HTTP sur le reseau local).
///
///  * Le code de jumelage ne circule que dans un en-tete, jamais dans une
///    adresse (les adresses finissent dans des journaux et l'historique).
///  * Les fichiers se lisent avec un jeton temporaire, signe avec le code,
///    valable 6 h et pour UN fichier. Changer le code annule tous les jetons.
///    (Un jeton ne peut pas servir une seule fois : un lecteur video relit
///    le fichier par morceaux.)
///  * Seules les adresses du reseau local sont acceptees.
///  * Pas de HTTPS : un certificat reconnu par les teles et telephones est
///    impossible pour une adresse locale. Ne jamais exposer le port a Internet.
class HomeAuth {
  static const tokenLife = Duration(hours: 6);

  /// Adresse du reseau local ou de l'appareil lui-meme ?
  static bool isLocal(InternetAddress a) {
    if (a.isLoopback || a.isLinkLocal) return true;
    final b = a.rawAddress;
    if (a.type == InternetAddressType.IPv4) {
      return b[0] == 10 ||
          (b[0] == 172 && b[1] >= 16 && b[1] <= 31) ||
          (b[0] == 192 && b[1] == 168) ||
          (b[0] == 100 && b[1] >= 64 && b[1] <= 127); // CGNAT (certains routeurs)
    }
    if (a.type == InternetAddressType.IPv6) {
      if ((b[0] & 0xfe) == 0xfc) return true; // fc00::/7 (local unique)
      // IPv4 encapsulee (::ffff:a.b.c.d)
      final mapped = b.sublist(0, 10).every((x) => x == 0) && b[10] == 0xff && b[11] == 0xff;
      if (mapped) return isLocal(InternetAddress.fromRawAddress(b.sublist(12)));
    }
    return false;
  }

  static bool sameText(String a, String b) {
    final x = utf8.encode(a), y = utf8.encode(b);
    var d = x.length ^ y.length;
    for (var i = 0; i < min(x.length, y.length); i++) {
      d |= x[i] ^ y[i];
    }
    return d == 0;
  }

  static String _b64(List<int> b) => base64Url.encode(b).replaceAll('=', '');

  static String _sig(String code, String body) =>
      _b64(Hmac(sha256, utf8.encode('canalix-home:$code')).convert(utf8.encode(body)).bytes);

  /// Jeton de lecture d'un fichier.
  static String fileToken(String code, String fileId, {DateTime? now}) {
    final exp = (now ?? DateTime.now()).add(tokenLife).millisecondsSinceEpoch;
    final body = _b64(utf8.encode(jsonEncode({'f': fileId, 'x': exp})));
    return '$body.${_sig(code, body)}';
  }

  /// Jeton valide pour ce fichier, avec ce code, et pas expire ?
  static bool checkFileToken(String code, String? token, String fileId, {DateTime? now}) {
    if (token == null || code.isEmpty) return false;
    final parts = token.split('.');
    if (parts.length != 2) return false;
    if (!sameText(_sig(code, parts[0]), parts[1])) return false;
    try {
      final j = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parts[0]))))
          as Map<String, dynamic>;
      return j['f'] == fileId &&
          (j['x'] as num) > (now ?? DateTime.now()).millisecondsSinceEpoch;
    } catch (_) {
      return false;
    }
  }
}
