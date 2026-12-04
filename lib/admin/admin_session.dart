import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../config/brand.dart';
import '../services/device_identity.dart' show SecretStore, SystemSecretStore;

/// Etape de la connexion administrateur.
enum AdminStep {
  signedOut,

  /// Mot de passe accepte ; il faut le code TOTP.
  mfaCode,

  /// Mot de passe accepte ; aucun TOTP encore : il faut l'ajouter.
  mfaEnroll,

  /// Compte prevu (courriel = secret ADMIN_EMAIL), administrateur pas encore
  /// initialise : l'initialisation peut etre lancee.
  setup,

  /// Administrateur reconnu par le serveur.
  admin,
}

/// Erreur lisible pour l'ecran de connexion.
class AdminError implements Exception {
  final String message;
  final int status;
  AdminError(this.message, [this.status = 0]);
  @override
  String toString() => message;
}

/// Session de l'administrateur unique.
///
/// L'app ne decide JAMAIS seule qui est administrateur : elle se connecte a
/// Supabase Auth (courriel, mot de passe, puis TOTP) et c'est la fonction
/// serveur `admin` qui reconnait, ou non, l'UUID du compte. Aucun mot de
/// passe, code ni cle d'administration n'est dans l'app.
///
/// Le jeton d'acces reste en memoire ; le jeton de renouvellement est garde
/// dans le stockage securise du systeme (Trousseau, Keystore, DPAPI)
/// seulement apres que le serveur a reconnu l'administrateur, pour passer
/// de la tele a l'administration sans se reconnecter.
class AdminSession extends ChangeNotifier {
  AdminSession({
    http.Client? client,
    SecretStore? store,
    String? baseUrl,
    String? apiKey,
  }) : _http = client ?? http.Client(),
       _store = store ?? const SystemSecretStore(),
       base =
           baseUrl ??
           Brand.licenseApi.replaceFirst(RegExp(r'/functions/v1/.*$'), ''),
       apiKey = apiKey ?? Brand.licenseKey;

  final http.Client _http;
  final SecretStore _store;
  final String base;
  final String apiKey;
  static const _storeKey = 'canalix_admin_session';

  AdminStep step = AdminStep.signedOut;
  String? email;
  String? _access;
  String? _refresh;
  DateTime _expires = DateTime(2000);
  String? _factorId;

  /// Ajout du TOTP : adresse otpauth:// (code QR) et cle a saisir a la main.
  String? enrollUri;
  String? enrollSecret;

  /// Faux si le stockage securise a refuse : session en memoire seulement.
  bool persisted = true;

  bool get isAdmin => step == AdminStep.admin;

  Map<String, String> get _headers => {
    'apikey': apiKey,
    'Content-Type': 'application/json',
  };
  Map<String, String> _bearer(String token) => {
    ..._headers,
    'Authorization': 'Bearer $token',
  };

  /// Relit une session administrateur gardee sur cet appareil. Aucun appel
  /// reseau : un utilisateur ordinaire n'a rien d'enregistre et rien ne change.
  Future<void> load() async {
    try {
      final raw = await _store.read(_storeKey);
      if (raw == null || raw.isEmpty) return;
      final j = jsonDecode(raw) as Map<String, dynamic>;
      _refresh = j['refresh'] as String?;
      email = j['email'] as String?;
      if (_refresh != null) {
        step = AdminStep.admin; // confirme par le serveur au premier appel
        notifyListeners();
      }
    } catch (_) {}
  }

  // ------------------------------------------------------ Supabase Auth
  Future<Map<String, dynamic>> _auth(
    String path, {
    Map<String, Object?>? body,
    String? token,
    String method = 'POST',
  }) async {
    final uri = Uri.parse('$base/auth/v1/$path');
    final http.Response r;
    try {
      final h = token == null ? _headers : _bearer(token);
      r = method == 'DELETE'
          ? await _http
                .delete(uri, headers: h)
                .timeout(const Duration(seconds: 15))
          : method == 'PUT'
          ? await _http
                .put(uri, headers: h, body: jsonEncode(body ?? {}))
                .timeout(const Duration(seconds: 15))
          : await _http
                .post(uri, headers: h, body: jsonEncode(body ?? {}))
                .timeout(const Duration(seconds: 15));
    } catch (_) {
      throw AdminError('Serveur injoignable. Vérifie la connexion Internet.');
    }
    final j = r.body.isEmpty
        ? <String, dynamic>{}
        : (jsonDecode(r.body) as Map<String, dynamic>);
    if (r.statusCode >= 400) {
      final code = '${j['error_code'] ?? j['code'] ?? j['error'] ?? ''}';
      if (code.contains('invalid_credentials') || code == 'invalid_grant') {
        throw AdminError('Courriel ou mot de passe incorrect.', r.statusCode);
      }
      if (code.contains('email_not_confirmed')) {
        throw AdminError(
          'Adresse courriel pas encore vérifiée : ouvre le lien reçu par courriel.',
          r.statusCode,
        );
      }
      if (code.contains('mfa_verification_failed') ||
          code.contains('invalid_code')) {
        throw AdminError('Code incorrect ou expiré.', r.statusCode);
      }
      if (r.statusCode == 429 || code.contains('rate_limit')) {
        throw AdminError(
          'Trop d\'essais. Réessaie dans quelques minutes.',
          r.statusCode,
        );
      }
      throw AdminError('Connexion refusée.', r.statusCode);
    }
    return j;
  }

  void _takeSession(Map<String, dynamic> j) {
    _access = j['access_token'] as String?;
    _refresh = j['refresh_token'] as String? ?? _refresh;
    final exp = (j['expires_in'] as num?)?.toInt() ?? 3600;
    _expires = DateTime.now().add(Duration(seconds: exp - 60));
    final user = j['user'];
    if (user is Map) email = user['email'] as String? ?? email;
  }

  /// Premiere connexion : lien d'invitation (ou de reinitialisation) recu par
  /// courriel. Accepte le lien du courriel (.../auth/v1/verify?token=...) ou
  /// l'adresse affichee apres l'avoir ouvert (#access_token=...). Le mot de
  /// passe choisi est envoye seulement a Supabase Auth, puis la connexion
  /// normale continue (TOTP). Ne donne aucun droit : le serveur verifie
  /// toujours l'UUID de l'administrateur.
  Future<void> setPasswordFromLink(
    String link,
    String mail,
    String password,
  ) async {
    final raw = link.trim();
    if (password.length < 12) {
      throw AdminError('Choisis un mot de passe d\'au moins 12 caractères.');
    }
    Uri uri;
    try {
      uri = Uri.parse(raw);
    } catch (_) {
      throw AdminError('Lien non reconnu. Colle le lien reçu par courriel.');
    }
    final frag = Uri.splitQueryString(uri.fragment);
    String? access =
        frag['access_token'] ?? uri.queryParameters['access_token'];
    if (access == null) {
      final tokenHash = uri.queryParameters['token'];
      final type = uri.queryParameters['type'] ?? 'invite';
      if (tokenHash == null || !uri.path.contains('/auth/v1/verify')) {
        throw AdminError('Lien non reconnu. Colle le lien reçu par courriel.');
      }
      final j = await _auth(
        'verify',
        body: {'type': type, 'token_hash': tokenHash},
      );
      access = j['access_token'] as String?;
    }
    if (access == null) {
      throw AdminError('Lien expiré. Demande une nouvelle invitation.');
    }
    await _auth(
      'user',
      token: access,
      method: 'PUT',
      body: {'password': password},
    );
    await signIn(mail, password);
  }

  /// Etape 1 : courriel et mot de passe (Supabase Auth).
  Future<void> signIn(String mail, String password) async {
    final j = await _auth(
      'token?grant_type=password',
      body: {'email': mail.trim(), 'password': password},
    );
    _takeSession(j);
    final factors = ((j['user'] as Map?)?['factors'] as List?) ?? const [];
    final verified = factors.cast<Map>().where(
      (f) => f['factor_type'] == 'totp' && f['status'] == 'verified',
    );
    if (verified.isNotEmpty) {
      _factorId = verified.first['id'] as String;
      step = AdminStep.mfaCode;
    } else {
      // Ajout d'un TOTP. Un essai precedent abandonne est retire d'abord.
      for (final f in factors.cast<Map>().where(
        (f) => f['status'] != 'verified',
      )) {
        try {
          await _auth('factors/${f['id']}', token: _access, method: 'DELETE');
        } catch (_) {}
      }
      final e = await _auth(
        'factors',
        token: _access,
        body: {
          'factor_type': 'totp',
          'friendly_name': 'Canalix ${DateTime.now().millisecondsSinceEpoch}',
          'issuer': 'Canalix',
        },
      );
      _factorId = e['id'] as String;
      enrollUri = (e['totp'] as Map?)?['uri'] as String?;
      enrollSecret = (e['totp'] as Map?)?['secret'] as String?;
      step = AdminStep.mfaEnroll;
    }
    notifyListeners();
  }

  /// Etape 2 : code a 6 chiffres. Le serveur decide ensuite si ce compte
  /// est l'administrateur.
  Future<void> verifyCode(String code) async {
    final id = _factorId;
    final token = _access;
    if (id == null || token == null) {
      throw AdminError('Recommence la connexion.');
    }
    final c = await _auth('factors/$id/challenge', token: token);
    final j = await _auth(
      'factors/$id/verify',
      token: token,
      body: {'challenge_id': c['id'], 'code': code.trim()},
    );
    _takeSession(j);
    enrollUri = null;
    enrollSecret = null;
    await _confirm();
  }

  /// Demande au serveur si ce compte est l'administrateur.
  Future<void> _confirm() async {
    final r = await _function('session', {});
    if (r['admin'] == true) {
      step = AdminStep.admin;
      await _save();
    } else if (r['setup'] == true) {
      step = AdminStep.setup;
    } else {
      await _clearLocal();
      throw AdminError('Accès refusé.');
    }
    notifyListeners();
  }

  /// Initialisation unique (compte prevu par ADMIN_EMAIL, avant toute
  /// initialisation). Verrouillee ensuite par le serveur.
  Future<void> initialize() async {
    await _function('initialize', {});
    await _confirm();
  }

  Future<void> _save() async {
    try {
      await _store.write(
        _storeKey,
        jsonEncode({'refresh': _refresh, 'email': email}),
      );
      persisted = true;
    } catch (_) {
      persisted = false; // session en memoire seulement
    }
  }

  Future<void> _renew() async {
    final r = _refresh;
    if (r == null) throw AdminError('session', 401);
    try {
      _takeSession(
        await _auth(
          'token?grant_type=refresh_token',
          body: {'refresh_token': r},
        ),
      );
    } on AdminError {
      await _clearLocal();
      throw AdminError('Session expirée : reconnecte-toi.', 401);
    }
    if (step == AdminStep.admin) await _save();
  }

  // ------------------------------------------------ Fonction « admin »
  Future<Map<String, dynamic>> _function(
    String action,
    Map<String, Object?> body, {
    bool retried = false,
  }) async {
    if (_access == null || DateTime.now().isAfter(_expires)) await _renew();
    final http.Response r;
    try {
      r = await _http
          .post(
            Uri.parse('$base/functions/v1/admin'),
            headers: _bearer(_access!),
            body: jsonEncode({...body, 'action': action}),
          )
          .timeout(const Duration(seconds: 30));
    } catch (_) {
      throw AdminError('Serveur injoignable. Vérifie la connexion Internet.');
    }
    Map<String, dynamic> j;
    try {
      j = jsonDecode(r.body) as Map<String, dynamic>;
    } catch (_) {
      j = {};
    }
    if (r.statusCode == 401 && !retried) {
      // Jeton expire ou session revoquee : un essai avec un jeton neuf.
      try {
        await _renew();
      } catch (_) {
        throw AdminError('Session expirée : reconnecte-toi.', 401);
      }
      return _function(action, body, retried: true);
    }
    if (r.statusCode == 401 || r.statusCode == 403) {
      if (j['error'] == 'mfa_required') {
        throw AdminError('Code à 6 chiffres requis.', r.statusCode);
      }
      if (r.statusCode == 401 || step == AdminStep.admin) await _clearLocal();
      throw AdminError(
        r.statusCode == 401
            ? 'Session expirée : reconnecte-toi.'
            : '${j['error'] ?? 'Accès refusé.'}',
        r.statusCode,
      );
    }
    if (r.statusCode >= 400) {
      throw AdminError(
        '${j['error'] ?? 'Erreur du serveur (${r.statusCode}).'}',
        r.statusCode,
      );
    }
    return j;
  }

  /// Appel d'une action du tableau de bord (verifiee par le serveur).
  Future<Map<String, dynamic>> call(
    String action, [
    Map<String, Object?> body = const {},
  ]) {
    if (step != AdminStep.admin) throw AdminError('Accès refusé.', 403);
    return _function(action, body);
  }

  /// Deconnexion : toutes les sessions administrateur sont fermees (serveur
  /// et Supabase Auth), puis la session locale est effacee.
  Future<void> signOut() async {
    try {
      if (step == AdminStep.admin) await _function('logout', {});
    } catch (_) {}
    final t = _access;
    if (t != null) {
      try {
        await _http
            .post(
              Uri.parse('$base/auth/v1/logout?scope=global'),
              headers: _bearer(t),
            )
            .timeout(const Duration(seconds: 10));
      } catch (_) {}
    }
    await _clearLocal();
  }

  /// Abandon de la connexion en cours (avant d'etre administrateur).
  Future<void> cancel() => _clearLocal();

  Future<void> _clearLocal() async {
    _access = null;
    _refresh = null;
    _factorId = null;
    enrollUri = null;
    enrollSecret = null;
    step = AdminStep.signedOut;
    try {
      // Effacee (le stockage n'a pas de suppression : valeur vide).
      await _store.write(_storeKey, '');
    } catch (_) {}
    notifyListeners();
  }
}
