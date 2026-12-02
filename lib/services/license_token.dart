import 'dart:convert';

import 'package:cryptography/cryptography.dart';

/// Contenu d'une licence signee par le serveur (Ed25519).
///
/// Le serveur signe { d: appareil, s: statut, p: forfait, e: fin, t: fin
/// d'essai, iat: heure du serveur }. L'app ne croit que ce qui est signe :
/// modifier le cache ou les reglages ne debloque rien.
class LicenseToken {
  final String device;
  final String status;
  final String? plan;
  final DateTime? expiresAt;
  final DateTime trialEndsAt;

  /// Heure du serveur au moment de la signature.
  final DateTime issuedAt;

  const LicenseToken({
    required this.device,
    required this.status,
    required this.plan,
    required this.expiresAt,
    required this.trialEndsAt,
    required this.issuedAt,
  });

  static List<int> _b64(String s) => base64Url.decode(base64Url.normalize(s));

  /// Verifie la signature et renvoie le contenu, ou null si invalide
  /// (signature fausse, autre appareil, contenu illisible).
  static Future<LicenseToken?> verify(
    String token,
    String publicKey,
    String device,
  ) async {
    try {
      final parts = token.split('.');
      if (parts.length != 2 || publicKey.isEmpty) return null;
      final ok = await Ed25519().verify(
        utf8.encode(parts[0]),
        signature: Signature(
          _b64(parts[1]),
          publicKey: SimplePublicKey(
            _b64(publicKey),
            type: KeyPairType.ed25519,
          ),
        ),
      );
      if (!ok) return null;
      final j = jsonDecode(utf8.decode(_b64(parts[0]))) as Map<String, dynamic>;
      if (j['d'] != device) return null;
      DateTime? d(Object? v) => v == null ? null : DateTime.tryParse('$v');
      return LicenseToken(
        device: device,
        status: '${j['s']}',
        plan: j['p'] as String?,
        expiresAt: d(j['e']),
        trialEndsAt: d(j['t']) ?? DateTime.fromMillisecondsSinceEpoch(0),
        issuedAt: DateTime.fromMillisecondsSinceEpoch(
          (j['iat'] as num).toInt(),
        ),
      );
    } catch (_) {
      return null;
    }
  }
}

/// Horloge protegee contre le recul de l'heure de l'appareil : on ne
/// revient jamais avant la plus grande heure deja vue (locale ou serveur).
class TrustedClock {
  DateTime _floor;
  TrustedClock(this._floor);

  DateTime get floor => _floor;

  /// Heure a utiliser pour les dates de fin.
  DateTime now([DateTime? local]) {
    final n = local ?? DateTime.now();
    if (n.isAfter(_floor)) _floor = n;
    return _floor;
  }

  /// Heure du serveur recue : elle fait foi si elle est plus tard.
  void sawServer(DateTime t) {
    if (t.isAfter(_floor)) _floor = t;
  }

  /// L'heure locale a ete reculee de plus d'une heure ?
  bool rolledBack([DateTime? local]) => (local ?? DateTime.now()).isBefore(
    _floor.subtract(const Duration(hours: 1)),
  );
}
