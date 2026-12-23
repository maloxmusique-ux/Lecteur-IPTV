import '../l10n/i18n.dart' show currentLang;
import 'package:flutter/foundation.dart' show kReleaseMode;
import 'dart:io';

import 'license_keys.dart';

/// Nom, contacts et serveur de licences de l'application.
/// Pour renommer l'app ou brancher le vrai serveur, tout se change ici
/// (et pour le serveur, aussi a la compilation avec --dart-define).
class Brand {
  Brand._();

  /// Nom court affiche dans l'app.
  static const name = 'Canalix';

  /// Nom complet (boutiques, recus).
  static const fullName = 'Canalix Player';

  /// Version affichee (garder en accord avec pubspec.yaml).
  static const version = '1.0.0';

  /// Editeur responsable (mentions legales). A remplacer par le nom
  /// legal (personne ou entreprise) qui publie l'app dans les boutiques.
  static const publisher = 'Canalix';
  static const publisherLocation = 'Québec, Canada';

  /// Adresse du service client.
  static const supportEmail = 'support@canalixtv.com';

  /// Site web (aide, conditions, confidentialite).
  static const website = 'https://canalixtv.com';

  /// URL de la fonction Supabase "license".
  static const licenseApi = String.fromEnvironment('LICENSE_API',
      defaultValue: 'https://buiiywtufkkcmsxtwxwa.supabase.co/functions/v1/license');

  /// Cle publique Supabase (publishable, faite pour etre dans l'app).
  static const licenseKey = String.fromEnvironment('LICENSE_KEY',
      defaultValue: 'sb_publishable_UranNxbB2tu9056H1dpACg_EQ33pwju');

  /// Mode test (essai et paiements simules, aucun serveur). Seulement avec
  /// --dart-define=CANALIX_TEST_MODE=true ET hors compilation « release » :
  /// une version de production (release) n'y entre jamais, meme si la
  /// variable est donnee par erreur. Essai personnel sur appareil :
  /// flutter run --profile --dart-define=CANALIX_TEST_MODE=true
  static const testMode = bool.fromEnvironment('CANALIX_TEST_MODE') && !kReleaseMode;

  /// Cles publiques des licences : celles de license_keys.dart, ou
  /// --dart-define=LICENSE_PUBKEYS=cle1,cle2 pour une compilation donnee.
  static const _pubKeysDefine = String.fromEnvironment('LICENSE_PUBKEYS');
  static List<String> get licensePubKeys => _pubKeysDefine.isNotEmpty
      ? [for (final k in _pubKeysDefine.split(',')) if (k.trim().isNotEmpty) k.trim()]
      : licensePublicKeys;

  /// Version complete et sure : mode test, ou cles publiques presentes.
  /// Sinon l'app bloque l'acces (voir LicenseService.misconfigured).
  static bool get securityConfigured => testMode || licensePubKeys.isNotEmpty;

  /// Canal de distribution, fixe a la compilation (--dart-define=STORE=...).
  /// apple : App Store / Mac App Store, google : Google Play,
  /// none : telechargement direct (Windows, Mac hors boutique, APK).
  /// L'iPhone passe toujours par l'App Store.
  static const _store = String.fromEnvironment('STORE');
  static String get store =>
      _store.isNotEmpty ? _store : (Platform.isIOS ? 'apple' : 'none');

  /// Paiement par la boutique (obligatoire chez Apple et Google) :
  /// pas de Stripe ni de codes maison dans ces versions.
  static bool get storeBilling => store == 'apple' || store == 'google';

  /// Pages publiques (exigees par les boutiques).
  static const pages = 'https://maloxmusique-ux.github.io/Lecteur-IPTV';
  static const privacyUrl = '$pages/confidentialite.html';
  static const termsUrl = '$pages/conditions.html';
  static const supportUrl = '$pages/aide.html';

  /// Duree de l'essai gratuit.
  static const trialDays = 7;
}

/// Montant en dollars canadiens selon la langue de l'interface.
String formatCad(int cents) {
  final n = (cents / 100).toStringAsFixed(2);
  return switch (currentLang) {
    'en' => 'CA\$$n',
    'es' => '${n.replaceAll('.', ',')} \$ CAD',
    'pt' => 'CA\$ ${n.replaceAll('.', ',')}',
    _ => '${n.replaceAll('.', ',')} \$ CA',
  };
}

/// Forfaits proposes (prix en cents, dollars canadiens).
enum Plan {
  monthly(1, 299),
  quarterly(3, 799),
  semiannual(6, 1299),
  yearly(12, 1999),
  // 199,00 $ CA, paiement unique (V3.2). Les acces a vie deja vendus
  // (39,99 $) restent a vie : le prix n'intervient pas dans la licence.
  lifetime(0, 19900);

  /// Duree en mois (0 = a vie).
  final int months;
  final int priceCents;
  const Plan(this.months, this.priceCents);

  /// Identifiant du produit dans l'App Store et Google Play.
  String get storeId => 'canalix_$name';

  bool get recurring => months > 0;

  /// Prix en dollars canadiens, ecrit clairement (199,00 \$ CA, CA\$199.00).
  String get price => formatCad(priceCents);

  /// Prix ramene au mois, pour comparer.
  double get monthlyEquivalent =>
      months == 0 ? 0 : priceCents / 100 / months;

  static Plan? byName(String? n) {
    for (final p in values) {
      if (p.name == n) return p;
    }
    return null;
  }
}
