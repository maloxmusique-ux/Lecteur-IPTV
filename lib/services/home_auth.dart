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

/// Protection du code de jumelage contre les essais au hasard.
///
///  * Par adresse : 10 codes faux = cette adresse bloquee 10 min (les autres
///    appareils du reseau continuent de fonctionner).
///  * Plafond global : au-dela de 50 codes faux en 10 min sur tout le reseau
///    (attaque depuis beaucoup d'adresses), seules les adresses deja
///    jumelees avec succes restent acceptees pendant 10 min.
class PairingGuard {
  PairingGuard({DateTime Function()? clock}) : _now = clock ?? DateTime.now;
  final DateTime Function() _now;

  static const perAddress = 10;
  static const global = 50;
  static const lockFor = Duration(minutes: 10);
  static const _maxTracked = 1024;

  final Map<String, ({int fails, DateTime since, DateTime? lockedUntil})> _byAddr = {};
  final Map<String, DateTime> _trusted = {};
  final List<DateTime> _recentFails = [];

  /// Resultat : 'ok', 'code' (faux) ou 'locked' (trop d'essais, reessayer
  /// plus tard).
  String check(String address, String given, String expected) {
    final now = _now();
    _recentFails.removeWhere((t) => now.difference(t) > lockFor);
    final a = _byAddr[address];
    if (a?.lockedUntil != null && now.isBefore(a!.lockedUntil!)) return 'locked';
    final trusted = _trusted[address] != null && now.difference(_trusted[address]!) < const Duration(days: 30);
    if (!trusted && _recentFails.length >= global) return 'locked';
    if (expected.isNotEmpty && HomeAuth.sameText(given, expected)) {
      _byAddr.remove(address);
      _trusted[address] = now;
      return 'ok';
    }
    _recentFails.add(now);
    var fails = 1;
    var since = now;
    if (a != null && now.difference(a.since) < lockFor) {
      fails = a.fails + 1;
      since = a.since;
    }
    _byAddr[address] = (
      fails: fails >= perAddress ? 0 : fails,
      since: since,
      lockedUntil: fails >= perAddress ? now.add(lockFor) : null,
    );
    if (_byAddr.length > _maxTracked) _byAddr.remove(_byAddr.keys.first);
    if (_trusted.length > _maxTracked) _trusted.remove(_trusted.keys.first);
    return fails >= perAddress ? 'locked' : 'code';
  }

  /// Code change : plus personne n'est considere comme jumele.
  void reset() {
    _byAddr.clear();
    _trusted.clear();
    _recentFails.clear();
  }
}
