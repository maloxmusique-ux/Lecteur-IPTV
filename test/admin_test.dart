// Administration integree (V3.2) : connexion Supabase Auth + TOTP, l'app ne
// decide jamais seule qui est administrateur, geste discret, retour a la tele
// sans reconnexion, deconnexion qui ferme tout.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:streamflow/admin/admin_dashboard.dart';
import 'package:streamflow/admin/admin_login_screen.dart';
import 'package:streamflow/admin/admin_session.dart';
import 'package:streamflow/services/device_identity.dart' show SecretStore;
import 'package:streamflow/ui/about_screen.dart';

class MemStore implements SecretStore {
  final Map<String, String> m = {};
  @override
  Future<String?> read(String key) async => m[key];
  @override
  Future<void> write(String key, String value) async => m[key] = value;
}

/// Faux serveur : Supabase Auth + fonction « admin ». Le role vient
/// UNIQUEMENT de la reponse du serveur (adminEmails), comme en vrai.
class FakeServer {
  FakeServer({
    this.adminEmails = const {'proprio@exemple.ca'},
    this.factor = true,
    this.initialized = true,
  });
  final Set<String> adminEmails;
  bool factor;
  bool initialized;
  final List<http.Request> requests = [];
  int refreshes = 0;
  String? passwordSet;
  bool refreshDead = false;
  bool revoked = false;
  String? userEmail;
  int _n = 0;

  http.Response _json(Object o, [int status = 200]) => http.Response(
    jsonEncode(o),
    status,
    headers: {'content-type': 'application/json'},
  );

  Future<http.Response> handle(http.Request r) async {
    requests.add(r);
    final p = r.url.path;
    final q = r.url.query;
    final body = r.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(r.body) as Map<String, dynamic>;
    if (p.endsWith('/auth/v1/token') && q.contains('password')) {
      if (body['password'] != 'bon-mot-de-passe') {
        return _json({'error_code': 'invalid_credentials'}, 400);
      }
      userEmail = body['email'] as String;
      return _json({
        'access_token': 'aal1-${++_n}',
        'refresh_token': 'r-$_n',
        'expires_in': 3600,
        'user': {
          'email': userEmail,
          'factors': factor
              ? [
                  {'id': 'f1', 'factor_type': 'totp', 'status': 'verified'},
                ]
              : [],
        },
      });
    }
    if (p.endsWith('/auth/v1/token') && q.contains('refresh_token')) {
      refreshes++;
      if (refreshDead) {
        return _json({'error_code': 'refresh_token_not_found'}, 400);
      }
      return _json({
        'access_token': 'aal2-${++_n}',
        'refresh_token': 'r-$_n',
        'expires_in': 3600,
      });
    }
    if (p.endsWith('/auth/v1/factors')) {
      return _json({
        'id': 'f2',
        'totp': {'uri': 'otpauth://totp/Canalix', 'secret': 'ABCDEF'},
      });
    }
    if (p.endsWith('/challenge')) return _json({'id': 'ch1'});
    if (p.endsWith('/auth/v1/verify') && body['token_hash'] != null) {
      if (body['token_hash'] != 'jeton-invitation') {
        return _json({'error_code': 'otp_expired'}, 403);
      }
      return _json({'access_token': 'invite-1', 'user': {}});
    }
    if (p.endsWith('/auth/v1/user') && r.method == 'PUT') {
      if (r.headers['Authorization'] != 'Bearer invite-1') {
        return _json({'error_code': 'bad_jwt'}, 401);
      }
      passwordSet = body['password'] as String?;
      return _json({'id': 'u1'});
    }
    if (p.endsWith('/verify')) {
      if (body['code'] != '123456') {
        return _json({'error_code': 'mfa_verification_failed'}, 422);
      }
      return _json({
        'access_token': 'aal2-${++_n}',
        'refresh_token': 'r-$_n',
        'expires_in': 3600,
        'user': {'email': userEmail},
      });
    }
    if (p.endsWith('/auth/v1/logout')) {
      revoked = true;
      return http.Response('', 204);
    }
    if (p.endsWith('/functions/v1/admin')) {
      final auth = r.headers['Authorization'] ?? '';
      if (!auth.startsWith('Bearer aal2-') || revoked) {
        return _json({'error': 'session'}, 401);
      }
      final action = body['action'];
      final isAdmin = initialized && adminEmails.contains(userEmail);
      if (action == 'initialize') {
        if (initialized) {
          return _json({
            'error': 'L\'administrateur est déjà initialisé.',
          }, 409);
        }
        initialized = true;
        return _json({'ok': true, 'initialized': true});
      }
      if (action == 'session') {
        if (isAdmin) return _json({'admin': true, 'email': userEmail});
        if (!initialized && adminEmails.contains(userEmail)) {
          return _json({'admin': false, 'setup': true});
        }
        return _json({'error': 'Accès refusé.'}, 403);
      }
      if (!isAdmin) return _json({'error': 'Accès refusé.'}, 403);
      if (action == 'logout') {
        revoked = true;
        return _json({'ok': true});
      }
      return _json({'ok': true, 'action': action});
    }
    return http.Response('not found', 404);
  }

  http.Client get client => MockClient(handle);
  List<String> get adminCalls => [
    for (final r in requests)
      if (r.url.path.endsWith('/functions/v1/admin'))
        '${jsonDecode(r.body)['action']}',
  ];
}

AdminSession session(FakeServer s, MemStore store) => AdminSession(
  client: s.client,
  store: store,
  baseUrl: 'https://p.supabase.co',
  apiKey: 'sb_publishable_x',
);

Future<AdminSession> loggedInAdmin(FakeServer s, MemStore store) async {
  final a = session(s, store);
  await a.signIn('proprio@exemple.ca', 'bon-mot-de-passe');
  await a.verifyCode('123456');
  return a;
}

void main() {
  test('1-2 utilisateur ordinaire : aucune session, aucune option, aucun appel reseau', () async {
    final s = FakeServer();
    final a = session(s, MemStore());
    await a.load();
    expect(a.isAdmin, isFalse);
    expect(a.step, AdminStep.signedOut);
    expect(s.requests, isEmpty);
  });

  test(
    '3-4 appel direct d\'une action admin sans etre administrateur : refuse',
    () async {
      final s = FakeServer();
      final a = session(s, MemStore());
      expect(() => a.call('stats'), throwsA(isA<AdminError>()));
      expect(
        s.requests,
        isEmpty,
        reason: 'refus local, et le serveur refuserait de toute facon',
      );
    },
  );

  test('5-6 utilisateur qui se connecte avec son propre compte et se dit admin : le serveur refuse', () async {
    final s = FakeServer();
    final store = MemStore();
    final a = session(s, store);
    await a.signIn('client@exemple.ca', 'bon-mot-de-passe');
    await expectLater(
      a.verifyCode('123456'),
      throwsA(
        isA<AdminError>().having((e) => e.message, 'message', 'Accès refusé.'),
      ),
    );
    expect(a.isAdmin, isFalse);
    expect(store.m['canalix_admin_session'] ?? '', isEmpty);
  });

  test('7-10 administrateur : mot de passe, TOTP, UUID reconnu par le serveur, panneau ouvert', () async {
    final s = FakeServer();
    final store = MemStore();
    final a = session(s, store);
    await a.signIn('proprio@exemple.ca', 'bon-mot-de-passe');
    expect(a.step, AdminStep.mfaCode);
    await expectLater(a.verifyCode('000000'), throwsA(isA<AdminError>()));
    expect(a.isAdmin, isFalse);
    await a.verifyCode('123456');
    expect(a.isAdmin, isTrue);
    expect(s.adminCalls, ['session']);
    // Le mot de passe ne va qu'a Supabase Auth, jamais a la fonction admin.
    for (final r in s.requests.where(
      (r) => r.url.path.endsWith('/functions/v1/admin'),
    )) {
      expect(r.body.contains('bon-mot-de-passe'), isFalse);
      expect(r.headers['Authorization'], startsWith('Bearer aal2-'));
    }
    expect(store.m['canalix_admin_session'], contains('refresh'));
  });

  test('mot de passe faux : refuse, rien de garde', () async {
    final s = FakeServer();
    final a = session(s, MemStore());
    await expectLater(
      a.signIn('proprio@exemple.ca', 'faux'),
      throwsA(isA<AdminError>()),
    );
    expect(a.step, AdminStep.signedOut);
  });

  test(
    'premier passage sans TOTP : ajout du TOTP (code QR) avant tout acces',
    () async {
      final s = FakeServer(factor: false);
      final a = session(s, MemStore());
      await a.signIn('proprio@exemple.ca', 'bon-mot-de-passe');
      expect(a.step, AdminStep.mfaEnroll);
      expect(a.enrollUri, startsWith('otpauth://'));
      await a.verifyCode('123456');
      expect(a.isAdmin, isTrue);
    },
  );

  test('11-13 retour a la tele puis retour a l\'administration sans se reconnecter', () async {
    final s = FakeServer();
    final store = MemStore();
    await loggedInAdmin(s, store);
    // L'app est fermee et rouverte (ou l'ecran admin quitte) : nouvelle session relue.
    final again = session(s, store);
    await again.load();
    expect(again.isAdmin, isTrue);
    final r = await again.call('stats');
    expect(r['action'], 'stats');
    expect(
      s.refreshes,
      1,
      reason: 'jeton renouvele, pas de mot de passe ni de code',
    );
  });

  test(
    '14-15 une autre adresse (meme avec TOTP valide) : acces refuse',
    () async {
      final s = FakeServer();
      final a = session(s, MemStore());
      await a.signIn('intrus@exemple.ca', 'bon-mot-de-passe');
      await expectLater(a.verifyCode('123456'), throwsA(isA<AdminError>()));
      expect(a.isAdmin, isFalse);
    },
  );

  test('16-17 initialisation : possible une fois pour le compte prevu, puis refusee', () async {
    final s = FakeServer(initialized: false);
    final a = session(s, MemStore());
    await a.signIn('proprio@exemple.ca', 'bon-mot-de-passe');
    await a.verifyCode('123456');
    expect(a.step, AdminStep.setup);
    await a.initialize();
    expect(a.isAdmin, isTrue);
    final b = session(s, MemStore());
    await b.signIn('proprio@exemple.ca', 'bon-mot-de-passe');
    await b.verifyCode('123456');
    expect(b.isAdmin, isTrue);
    await expectLater(
      b.call('initialize'),
      throwsA(isA<AdminError>().having((e) => e.status, 'status', 409)),
    );
  });

  test('18-20 deconnexion : sessions fermees (serveur et Supabase Auth), plus aucun acces', () async {
    final s = FakeServer();
    final store = MemStore();
    final a = await loggedInAdmin(s, store);
    await a.signOut();
    expect(a.isAdmin, isFalse);
    expect(s.adminCalls.last, 'logout');
    expect(
      s.requests.any(
        (r) =>
            r.url.path.endsWith('/auth/v1/logout') &&
            r.url.query.contains('scope=global'),
      ),
      isTrue,
    );
    expect(store.m['canalix_admin_session'], isEmpty);
    expect(() => a.call('stats'), throwsA(isA<AdminError>()));
    // Une copie de l'ancienne session (autre appareil) est refusee aussi.
    s.refreshDead = true;
    final other = session(
      s,
      MemStore()
        ..m['canalix_admin_session'] = jsonEncode({
          'refresh': 'r-1',
          'email': 'proprio@exemple.ca',
        }),
    );
    await other.load();
    await expectLater(other.call('stats'), throwsA(isA<AdminError>()));
    expect(other.isAdmin, isFalse);
  });

  testWidgets(
    'geste discret : 9 appuis sur le logo = rien, 10 = ecran de connexion (pas le panneau)',
    (tester) async {
      final a = session(FakeServer(), MemStore());
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: a,
          child: const MaterialApp(home: AboutScreen()),
        ),
      );
      final logo = find.byType(Image).first;
      for (var i = 0; i < 9; i++) {
        await tester.tap(logo);
        await tester.pump(const Duration(milliseconds: 100));
      }
      await tester.pumpAndSettle();
      expect(find.byType(AdminLoginScreen), findsNothing);
      await tester.tap(logo);
      await tester.pumpAndSettle();
      expect(find.byType(AdminLoginScreen), findsOneWidget);
      expect(find.byType(AdminDashboard), findsNothing);
    },
  );

  testWidgets(
    'ecran A propos : aucun texte d\'administration visible pour un client',
    (tester) async {
      final a = session(FakeServer(), MemStore());
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: a,
          child: const MaterialApp(home: AboutScreen()),
        ),
      );
      expect(find.textContaining('Admin'), findsNothing);
      expect(find.textContaining('admin'), findsNothing);
    },
  );

  testWidgets(
    'tableau de bord : les 7 onglets s\'affichent ; « Télé » revient a l\'app sans deconnexion',
    (tester) async {
      tester.view.physicalSize = const Size(1400, 2400);
      addTearDown(tester.view.reset);
      final s = FakeServer();
      final store = MemStore();
      late AdminSession a;
      await tester.runAsync(() async => a = await loggedInAdmin(s, store));
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: a,
          child: MaterialApp(
            home: Builder(
              builder: (c) => Scaffold(
                body: Center(
                  child: TextButton(
                    onPressed: () => openAdmin(c),
                    child: const Text('Chaînes'),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Chaînes'));
      await tester.pump();
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 50)),
      );
      await tester.pumpAndSettle();
      expect(find.byType(AdminDashboard), findsOneWidget);
      for (final tab in [
        'Appareils',
        'Stripe',
        'Boutiques',
        'Codes',
        'Journal',
        'Technique',
        'Vue d\'ensemble',
      ]) {
        await tester.tap(find.text(tab));
        await tester.pump();
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull, reason: tab);
      }
      await tester.tap(find.text('Télé'));
      await tester.pumpAndSettle();
      expect(find.text('Chaînes'), findsOneWidget);
      expect(a.isAdmin, isTrue);
      expect(
        s.adminCalls.toSet().containsAll({
          'stats',
          'devices',
          'payments',
          'store',
          'listCodes',
          'audit',
          'tech',
        }),
        isTrue,
      );
    },
  );

  test('premiere connexion : lien d\'invitation, nouveau mot de passe, puis TOTP', () async {
    final s = FakeServer();
    final a = session(s, MemStore());
    await expectLater(
      a.setPasswordFromLink('https://p.supabase.co/auth/v1/verify?token=jeton-invitation&type=invite', 'proprio@exemple.ca', 'court'),
      throwsA(isA<AdminError>()),
    );
    await a.setPasswordFromLink(
      'https://p.supabase.co/auth/v1/verify?token=jeton-invitation&type=invite&redirect_to=http://localhost:3000',
      'proprio@exemple.ca',
      'bon-mot-de-passe',
    );
    expect(s.passwordSet, 'bon-mot-de-passe');
    expect(a.step, AdminStep.mfaCode);
    expect(a.isAdmin, isFalse);
    final b = session(FakeServer(), MemStore());
    await expectLater(
      b.setPasswordFromLink('https://exemple.ca/autre', 'proprio@exemple.ca', 'bon-mot-de-passe'),
      throwsA(isA<AdminError>()),
    );
  });

  test('premiere connexion : adresse apres ouverture du lien (#access_token)', () async {
    final s = FakeServer();
    final a = session(s, MemStore());
    await a.setPasswordFromLink(
      'http://localhost:3000/#access_token=invite-1&expires_in=3600&type=invite',
      'proprio@exemple.ca',
      'bon-mot-de-passe',
    );
    expect(s.passwordSet, 'bon-mot-de-passe');
  });
}
