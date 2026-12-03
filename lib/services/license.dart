import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../config/brand.dart';
import 'device_identity.dart';
import 'install_hint.dart';
import 'license_token.dart';
import 'store_billing.dart';

enum LicenseStatus { trial, active, expired }

/// Un paiement (recu).
class Payment {
  final DateTime date;
  final int amountCents;
  final String currency;
  final Plan? plan;
  final String receiptUrl;

  const Payment(
    this.date,
    this.amountCents,
    this.currency,
    this.plan,
    this.receiptUrl,
  );

  factory Payment.fromJson(Map<String, dynamic> j) => Payment(
    DateTime.tryParse('${j['date']}') ?? DateTime.now(),
    (j['amount'] as num?)?.toInt() ?? 0,
    '${j['currency'] ?? 'cad'}',
    Plan.byName(j['plan'] as String?),
    '${j['receiptUrl'] ?? ''}',
  );

  Map<String, dynamic> toJson() => {
    'date': date.toIso8601String(),
    'amount': amountCents,
    'currency': currency,
    'plan': plan?.name,
    'receiptUrl': receiptUrl,
  };
}

/// Etat de la licence de cet appareil.
class LicenseInfo {
  final LicenseStatus status;
  final DateTime trialEndsAt;
  final Plan? plan;

  /// Fin de la periode payee (null = a vie).
  final DateTime? expiresAt;

  /// Renouvellement automatique actif (abonnements).
  final bool autoRenew;

  /// stripe, apple, google, gift ou test.
  final String source;
  final List<Payment> payments;

  /// Licence pas verifiee aupres du serveur depuis trop longtemps (ou heure
  /// de l'appareil reculee) : il faut se connecter a Internet.
  final bool needsOnline;

  /// Pourquoi le serveur n'a pas donne d'essai (information, non signee) :
  /// already_used (deja utilise sur cet appareil), network_limit.
  final String? trialNote;

  /// Appareil suspendu par le serveur (identite copiee sur d'autres
  /// appareils). L'etat signe est alors « expire ».
  final bool suspended;

  const LicenseInfo({
    required this.status,
    required this.trialEndsAt,
    this.plan,
    this.expiresAt,
    this.autoRenew = false,
    this.source = '',
    this.payments = const [],
    this.needsOnline = false,
    this.trialNote,
    this.suspended = false,
  });

  LicenseInfo copyWith({LicenseStatus? status, bool? needsOnline}) =>
      LicenseInfo(
        status: status ?? this.status,
        trialEndsAt: trialEndsAt,
        plan: plan,
        expiresAt: expiresAt,
        autoRenew: autoRenew,
        source: source,
        payments: payments,
        needsOnline: needsOnline ?? this.needsOnline,
        trialNote: trialNote,
        suspended: suspended,
      );

  bool get canPlay => status != LicenseStatus.expired;

  int get trialDaysLeft {
    final h = trialEndsAt.difference(LicenseService.clockNow()).inHours;
    return h <= 0 ? 0 : (h / 24).ceil();
  }

  factory LicenseInfo.fromJson(Map<String, dynamic> j) {
    DateTime? d(String k) => j[k] == null ? null : DateTime.tryParse('${j[k]}');
    return LicenseInfo(
      status: LicenseStatus.values.firstWhere(
        (s) => s.name == j['status'],
        orElse: () => LicenseStatus.expired,
      ),
      trialEndsAt: d('trialEndsAt') ?? DateTime.now(),
      plan: Plan.byName(j['plan'] as String?),
      expiresAt: d('expiresAt'),
      autoRenew: j['autoRenew'] == true,
      source: '${j['source'] ?? ''}',
      payments: [
        for (final p in (j['payments'] as List? ?? const []))
          Payment.fromJson(p as Map<String, dynamic>),
      ],
      trialNote: j['trialNote'] as String?,
      suspended: j['suspended'] == true,
    );
  }

  Map<String, dynamic> toJson() => {
    'status': status.name,
    'trialEndsAt': trialEndsAt.toIso8601String(),
    'plan': plan?.name,
    'expiresAt': expiresAt?.toIso8601String(),
    'autoRenew': autoRenew,
    'source': source,
    'payments': [for (final p in payments) p.toJson()],
    if (suspended) 'suspended': true,
  };
}

/// Resultat d'une demande de paiement.
class CheckoutSession {
  final String url;
  const CheckoutSession(this.url);
}

/// Licence par appareil : essai gratuit, abonnement, annulation.
///
/// L'appareil est identifie par une adresse de type MAC generee une fois
/// (les vraies adresses MAC ne sont plus lisibles par les apps sur iPhone
/// et Android). Un secret aleatoire, connu seulement de l'appareil,
/// empeche quelqu'un d'autre d'annuler ou de modifier son abonnement.
class LicenseService extends ChangeNotifier {
  /// Jours sans verification aupres du serveur avant de demander Internet.
  static const offlineDays = 7;

  /// Horloge protegee (partagee, pour les calculs de jours restants).
  static TrustedClock _clock = TrustedClock(
    DateTime.fromMillisecondsSinceEpoch(0),
  );
  static DateTime clockNow() => _clock.now();

  /// [client], [pubKeys] et [api] ne servent qu'aux tests.
  LicenseService(
      {http.Client? client, List<String>? pubKeys, String? api, SecretStore? secretStore})
      : _http = client ?? http.Client(),
        _pubKeys = pubKeys ?? Brand.licensePubKeys,
        _api = api ?? Brand.licenseApi,
        _secretStore = secretStore ?? const SystemSecretStore();

  final SecretStore _secretStore;

  final http.Client _http;
  final List<String> _pubKeys;
  final String _api;

  /// Hors mode test, TOUTE licence doit etre signee par le serveur : il n'y
  /// a aucun chemin ou une reponse ou un cache non signe donne un acces.
  bool get _signed => !Brand.testMode;

  /// Version compilee sans cle publique : aucun acces possible (jamais de
  /// verification desactivee en silence).
  bool get misconfigured => !Brand.testMode && _pubKeys.isEmpty;

  late SharedPreferences _prefs;

  /// Derniere licence signee valide.
  LicenseToken? _token;
  late String mac;
  late String _secret;

  LicenseInfo info = LicenseInfo(
    status: LicenseStatus.trial,
    trialEndsAt: DateTime.now().add(const Duration(days: Brand.trialDays)),
  );

  bool loading = false;
  String? error;
  Timer? _timer;

  /// Achats App Store / Google Play (versions publiees dans ces boutiques).
  final StoreBilling? _store = Brand.storeBilling ? StoreBilling() : null;

  /// Boutique active. En developpement (pas de serveur de licences) et tant
  /// que les produits ne sont pas crees dans la boutique, l'app garde
  /// l'essai et les paiements simules pour pouvoir etre testee.
  StoreBilling? get store {
    final st = _store;
    if (st == null) return null;
    if (Brand.testMode && st.products.isEmpty) return null;
    return st;
  }

  /// Derniere reponse du serveur (acces offert par le portail, etc.).
  LicenseInfo? _server;

  bool get canPlay => info.canPlay;

  Future<void> init() async {
    _prefs = await SharedPreferences.getInstance();
    await _loadIdentity();
    _clock = TrustedClock(
      DateTime.fromMillisecondsSinceEpoch(_prefs.getInt('license_clock') ?? 0),
    );
    LicenseInfo? cachedInfo;
    final cached = _prefs.getString('license_cache');
    if (cached != null) {
      try {
        cachedInfo = LicenseInfo.fromJson(
          jsonDecode(cached) as Map<String, dynamic>,
        );
      } catch (_) {}
    }
    if (misconfigured) {
      error = 'build_config';
      info = LicenseInfo(status: LicenseStatus.expired, trialEndsAt: DateTime.now());
    } else if (_signed) {
      // Seule la licence signee fait foi ; le cache ne sert qu'aux details
      // (recus, renouvellement).
      final t = _prefs.getString('license_token');
      _token = t == null ? null : await LicenseToken.verify(t, _pubKeys, mac);
      if (_token != null) {
        info = _fromToken(_token!, cachedInfo);
      } else {
        // Jamais verifie : essai local plafonne a partir du premier lancement.
        final first =
            _prefs.getInt('license_first_run') ??
            _clock.now().millisecondsSinceEpoch;
        await _prefs.setInt('license_first_run', first);
        info = LicenseInfo(
          status: LicenseStatus.trial,
          trialEndsAt: DateTime.fromMillisecondsSinceEpoch(first)
              .add(const Duration(days: Brand.trialDays)),
        );
      }
      info = _storeMerge(_recompute(info));
    } else if (cachedInfo != null) {
      // Mode test seulement.
      info = _recompute(cachedInfo);
    }
    if (_store != null) {
      _store.addListener(() {
        _set(_server ?? info);
        unawaited(_syncStore());
      });
      unawaited(_store.init());
    }
    unawaited(refresh());
    // Verification reguliere (fin d'essai, renouvellement).
    _timer = Timer.periodic(const Duration(minutes: 30), (_) => refresh());
  }

  /// Identite de l'appareil, gardee hors des reglages (survit a une
  /// restauration de sauvegarde et a l'effacement du cache).
  Future<void> _loadIdentity() async {
    File? file;
    try {
      final dir = await getApplicationSupportDirectory();
      file = File('${dir.path}/device.json');
    } catch (_) {}
    final store = DeviceIdentityStore(secure: _secretStore, prefs: _prefs, legacyFile: file);
    final id = await store.load();
    mac = id.mac;
    _secret = id.secret;
    identityStorage = store.storage;
  }

  /// Ou est garde le secret de l'appareil (memoryOnly = probleme signale).
  IdentityStorage identityStorage = IdentityStorage.secure;

  /// Versions boutiques : l'abonnement vient d'Apple ou de Google. L'essai
  /// gratuit est l'offre de bienvenue de la boutique (pas de minuterie
  /// maison). Un acces offert par le portail reste valable.
  LicenseInfo _storeMerge(LicenseInfo i) {
    final st = store;
    if (st == null) return i;
    // Le serveur a verifie l'achat aupres d'Apple / Google : sa reponse fait foi.
    if (!Brand.testMode && i.status == LicenseStatus.active) return i;
    final plan = st.entitled;
    // Un achat declare par l'appareil n'est jamais cru tel quel : il faut la
    // reponse signee du serveur, qui l'a verifie aupres d'Apple ou Google.
    // (Mode test seulement : achats simules.)
    if (plan != null && Brand.testMode) {
      return LicenseInfo(
        status: LicenseStatus.active,
        trialEndsAt: i.trialEndsAt,
        plan: plan,
        autoRenew: plan.recurring,
        source: Brand.store,
        payments: i.payments,
      );
    }
    if (i.status == LicenseStatus.active && i.source == 'gift') return i;
    if (i.needsOnline) return i;
    return LicenseInfo(
      status: LicenseStatus.expired,
      trialEndsAt: DateTime.now(),
      payments: i.payments,
    );
  }

  /// Statut recalcule localement (fin d'essai ou d'abonnement sans reseau).
  LicenseInfo _recompute(LicenseInfo i) {
    final now = _clock.now();
    if (misconfigured) {
      return LicenseInfo(status: LicenseStatus.expired, trialEndsAt: i.trialEndsAt);
    }
    if (_signed && _token != null) {
      // Trop longtemps sans verification (heure SIGNEE de la licence), ou
      // heure de l'appareil reculee.
      final stale =
          now.difference(_token!.issuedAt) > const Duration(days: offlineDays);
      if ((stale || _clock.rolledBack()) && i.status != LicenseStatus.expired) {
        return i.copyWith(status: LicenseStatus.expired, needsOnline: true);
      }
    }
    // Abonnement echu (3 jours de grace si le renouvellement est en cours).
    final grace = i.autoRenew ? const Duration(days: 3) : Duration.zero;
    if (i.status == LicenseStatus.active &&
        i.expiresAt != null &&
        i.expiresAt!.add(grace).isBefore(now)) {
      return LicenseInfo(
        status: LicenseStatus.expired,
        trialEndsAt: i.trialEndsAt,
        plan: i.plan,
        expiresAt: i.expiresAt,
        source: i.source,
        payments: i.payments,
      );
    }
    if (i.status == LicenseStatus.trial && i.trialEndsAt.isBefore(now)) {
      return LicenseInfo(
        status: LicenseStatus.expired,
        trialEndsAt: i.trialEndsAt,
        payments: i.payments,
      );
    }
    return i;
  }

  void _set(LicenseInfo i) {
    _server = i;
    info = _storeMerge(_recompute(i));
    _prefs.setString('license_cache', jsonEncode(_server!.toJson()));
    _prefs.setInt('license_clock', _clock.floor.millisecondsSinceEpoch);
    notifyListeners();
  }

  /// Etat tire de la licence signee ; les details non signes (recus,
  /// renouvellement, source) viennent de la reponse ou du cache.
  LicenseInfo _fromToken(LicenseToken t, LicenseInfo? extra) {
    final same = extra != null && extra.plan?.name == t.plan;
    return LicenseInfo(
      status: LicenseStatus.values.firstWhere(
        (s) => s.name == t.status,
        orElse: () => LicenseStatus.expired,
      ),
      trialEndsAt: t.trialEndsAt,
      plan: Plan.byName(t.plan),
      expiresAt: t.expiresAt,
      // Signe par le serveur (jamais pris dans le cache).
      autoRenew: t.renews,
      source: same ? extra.source : '',
      payments: extra?.payments ?? const [],
      trialNote: extra?.trialNote,
      // Information seulement : l'acces est deja coupe par l'etat signe.
      suspended: t.status == 'expired' && (extra?.suspended ?? false),
    );
  }

  /// Reponse du serveur -> etat. Avec la cle publique, la licence signee
  /// est obligatoire et doit concerner cet appareil.
  Future<LicenseInfo> _fromServer(Map<String, dynamic> j) async {
    final loose = LicenseInfo.fromJson(j);
    final st = DateTime.tryParse('${j['serverTime'] ?? ''}');
    if (!_signed) {
      if (st != null) _clock.sawServer(st);
      return loose;
    }
    final t = await LicenseToken.verify('${j['token'] ?? ''}', _pubKeys, mac);
    if (t == null) throw Exception('bad_signature');
    // Une licence plus ancienne que celle deja connue est refusee (rejeu).
    if (_token != null && t.issuedAt.isBefore(_token!.issuedAt)) {
      throw Exception('stale_license');
    }
    _clock.sawServer(t.issuedAt);
    _token = t;
    await _prefs.setString('license_token', '${j['token']}');
    return _fromToken(t, loose);
  }

  /// Achats deja envoyes au serveur (identifiant boutique -> donnees).
  final Map<String, String> _sentReceipts = {};

  /// Envoie au serveur les achats App Store / Google Play a verifier.
  Future<void> _syncStore() async {
    final st = _store;
    if (st == null || Brand.testMode || _erased) return;
    for (final r in st.receipts) {
      if (_sentReceipts[r.productId] == r.data) continue;
      try {
        final j = await _call('store', {
          'store': Brand.store,
          'product': r.productId,
          'data': r.data,
        });
        _sentReceipts[r.productId] = r.data;
        error = null;
        _set(await _fromServer(j));
      } catch (e) {
        final m = '$e';
        // Le serveur ne peut pas encore verifier cette boutique : pas
        // d'acces (message clair), jamais d'achat cru sur parole.
        if (m.contains('store_not_configured')) error = 'store_not_configured';
        if (m.contains('too_many_transfers')) error = 'too_many_transfers';
        _set(_server ?? info);
      }
    }
  }

  // ------------------------------------------------------------- Serveur

  /// Apres « Supprimer mes donnees » : plus aucun appel au serveur, sinon
  /// l'appareil y serait recree.
  bool _erased = false;

  Future<Map<String, dynamic>> _call(
    String action, [
    Map<String, Object?> extra = const {},
  ]) async {
    if (_erased) throw Exception('erased');
    if (Brand.testMode) return _testCall(action, extra);
    final hint = await InstallHint.get();
    final res = await _http
        .post(
          Uri.parse(_api),
          headers: {
            'Content-Type': 'application/json',
            if (Brand.licenseKey.isNotEmpty)
              'Authorization': 'Bearer ${Brand.licenseKey}',
            if (Brand.licenseKey.isNotEmpty) 'apikey': Brand.licenseKey,
          },
          body: jsonEncode({
            'action': action,
            'device': mac,
            'secret': _secret,
            'platform': Platform.operatingSystem,
            'hint': ?hint,
            ...extra,
          }),
        )
        .timeout(const Duration(seconds: 20));
    final body = jsonDecode(utf8.decode(res.bodyBytes));
    if (res.statusCode >= 400) {
      throw Exception(
        body is Map
            ? body['error'] ?? 'HTTP ${res.statusCode}'
            : 'HTTP ${res.statusCode}',
      );
    }
    return body as Map<String, dynamic>;
  }

  Future<void> refresh() async {
    if (misconfigured) {
      error = 'build_config';
      notifyListeners();
      return;
    }
    unawaited(_store?.refresh());
    try {
      final j = await _call('status');
      error = null;
      _set(await _fromServer(j));
    } catch (e) {
      // Hors ligne : on garde le dernier etat connu.
      error = '$e';
      _set(info);
    }
  }

  /// Demande une page de paiement pour un forfait.
  Future<CheckoutSession> checkout(Plan plan) async {
    final j = await _call('checkout', {'plan': plan.name});
    return CheckoutSession('${j['url']}');
  }

  /// Annule le renouvellement (l'acces reste actif jusqu'a la fin).
  Future<void> cancel() async {
    loading = true;
    notifyListeners();
    try {
      _set(await _fromServer(await _call('cancel')));
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// Efface l'appareil sur le serveur (licence, paiements lies, codes).
  /// Les abonnements Apple / Google se resilient dans le compte de la
  /// boutique : l'app ne peut pas le faire a la place de la personne.
  Future<void> deleteRemote() async {
    _timer?.cancel();
    if (Brand.testMode) {
      await _prefs.remove('license_test');
      _erased = true;
      return;
    }
    try {
      final j = await _call('delete');
      if (j['deleted'] != true) throw Exception('delete failed');
      _erased = true;
      for (final k in const [
        'license_token',
        'license_verified',
        'license_cache',
      ]) {
        await _prefs.remove(k);
      }
    } catch (_) {
      _timer = Timer.periodic(const Duration(minutes: 30), (_) => refresh());
      rethrow;
    }
  }

  /// Reactive le renouvellement apres une annulation.
  Future<void> resume() async {
    loading = true;
    notifyListeners();
    try {
      _set(await _fromServer(await _call('resume')));
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// Utilise un code cadeau. Renvoie null si c'est bon, sinon la cle
  /// de traduction de l'erreur.
  Future<String?> redeem(String code) async {
    loading = true;
    notifyListeners();
    try {
      _set(await _fromServer(await _call('redeem', {'code': code})));
      return null;
    } catch (e) {
      final m = '$e';
      for (final k in const [
        'invalid_code',
        'used',
        'already_redeemed',
        'already_subscribed',
        'already_lifetime',
      ]) {
        if (m.contains(k)) return 'code_err_$k';
      }
      return 'code_err_network';
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// Attend la confirmation du paiement (apres la page de paiement).
  Future<bool> waitForActivation({
    Duration timeout = const Duration(minutes: 15),
  }) async {
    final end = DateTime.now().add(timeout);
    while (DateTime.now().isBefore(end)) {
      await refresh();
      if (info.status == LicenseStatus.active) return true;
      await Future<void>.delayed(const Duration(seconds: 3));
    }
    return false;
  }

  // ------------------------------------------- Mode test (sans serveur)

  /// Simule le serveur localement pour essayer les ecrans.
  Future<Map<String, dynamic>> _testCall(
    String action,
    Map<String, Object?> extra,
  ) async {
    await Future<void>.delayed(const Duration(milliseconds: 300));
    final raw = _prefs.getString('license_test');
    final now = DateTime.now();
    Map<String, dynamic> s = raw == null
        ? {
            'trialEndsAt': now
                .add(const Duration(days: Brand.trialDays))
                .toIso8601String(),
            'payments': <Map<String, dynamic>>[],
          }
        : jsonDecode(raw) as Map<String, dynamic>;
    switch (action) {
      case 'checkout':
        final plan = Plan.byName(extra['plan'] as String?) ?? Plan.monthly;
        return {'url': 'test://checkout/${plan.name}'};
      case 'pay': // appele par l'ecran de paiement simule
        final plan = Plan.byName(extra['plan'] as String?) ?? Plan.monthly;
        s['plan'] = plan.name;
        s['paidAt'] = now.toIso8601String();
        s['expiresAt'] = plan.recurring
            ? DateTime(
                now.year,
                now.month + plan.months,
                now.day,
              ).toIso8601String()
            : null;
        s['autoRenew'] = plan.recurring;
        s['source'] = 'test';
        (s['payments'] as List).insert(0, {
          'date': now.toIso8601String(),
          'amount': plan.priceCents,
          'currency': 'cad',
          'plan': plan.name,
          'receiptUrl': '',
        });
      case 'cancel':
        s['autoRenew'] = false;
      case 'resume':
        if (s['plan'] != null) s['autoRenew'] = true;
      case 'redeem':
        // Codes d'essai : TEST-1M, TEST-12M, TEST-VIE.
        final code = '${extra['code']}'.toUpperCase().replaceAll(
          RegExp('[^A-Z0-9]'),
          '',
        );
        const months = {'TEST1M': 1, 'TEST12M': 12, 'TESTVIE': 0};
        final m = months[code];
        if (m == null) throw Exception('invalid_code');
        final used = (s['codes'] as List?)?.cast<String>() ?? <String>[];
        if (used.contains(code)) throw Exception('already_redeemed');
        if (s['plan'] == 'lifetime') throw Exception('already_lifetime');
        if (s['autoRenew'] == true) throw Exception('already_subscribed');
        s['codes'] = [...used, code];
        if (m == 0) {
          s['plan'] = 'lifetime';
          s['expiresAt'] = null;
        } else {
          final cur = s['expiresAt'] == null
              ? null
              : DateTime.parse(s['expiresAt'] as String);
          final base = cur != null && cur.isAfter(now) ? cur : now;
          s['plan'] = m == 1 ? 'monthly' : 'yearly';
          s['expiresAt'] = DateTime(
            base.year,
            base.month + m,
            base.day,
          ).toIso8601String();
        }
        s['autoRenew'] = false;
        s['source'] = 'gift';
      case 'reset':
        s = {
          'trialEndsAt': now
              .add(
                Duration(days: extra['expired'] == true ? -1 : Brand.trialDays),
              )
              .toIso8601String(),
          'payments': <Map<String, dynamic>>[],
        };
    }
    await _prefs.setString('license_test', jsonEncode(s));
    final plan = s['plan'] as String?;
    final exp = s['expiresAt'] == null
        ? null
        : DateTime.parse(s['expiresAt'] as String);
    final active = plan != null && (exp == null || exp.isAfter(now));
    final trialEnd = DateTime.parse(s['trialEndsAt'] as String);
    return {
      'status': active
          ? 'active'
          : (trialEnd.isAfter(now) && plan == null ? 'trial' : 'expired'),
      'trialEndsAt': s['trialEndsAt'],
      'plan': plan,
      'expiresAt': s['expiresAt'],
      'autoRenew': s['autoRenew'] ?? false,
      'source': s['source'] ?? 'test',
      'payments': s['payments'],
    };
  }

  /// Mode test : simule un paiement reussi.
  Future<void> testPay(Plan plan) async {
    _set(LicenseInfo.fromJson(await _testCall('pay', {'plan': plan.name})));
  }

  /// Mode test : recommence l'essai (ou le termine) pour essayer les ecrans.
  Future<void> testReset({bool expired = false}) async {
    _set(LicenseInfo.fromJson(await _testCall('reset', {'expired': expired})));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }
}
