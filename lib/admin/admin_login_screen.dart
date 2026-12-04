import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:qr_flutter/qr_flutter.dart';

import 'admin_dashboard.dart';
import 'admin_session.dart';

/// Ouvre l'administration : le tableau de bord si la session est deja
/// reconnue, sinon l'ecran de connexion. Le geste qui mene ici ne protege
/// rien : seule la verification du serveur compte.
void openAdmin(BuildContext context) {
  final s = context.read<AdminSession>();
  Navigator.of(context).push(
    MaterialPageRoute(
      builder: (_) =>
          s.isAdmin ? const AdminDashboard() : const AdminLoginScreen(),
    ),
  );
}

/// Ecran de connexion discret (en francais : un seul administrateur).
class AdminLoginScreen extends StatefulWidget {
  const AdminLoginScreen({super.key});

  @override
  State<AdminLoginScreen> createState() => _AdminLoginScreenState();
}

class _AdminLoginScreenState extends State<AdminLoginScreen> {
  final _mail = TextEditingController();
  final _pass = TextEditingController();
  final _code = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _mail.dispose();
    _pass.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() f) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await f();
      if (!mounted) return;
      if (context.read<AdminSession>().isAdmin) {
        Navigator.of(context).pushReplacement(
          MaterialPageRoute(builder: (_) => const AdminDashboard()),
        );
      }
    } on AdminError catch (e) {
      setState(() => _error = e.message);
    } catch (_) {
      setState(() => _error = 'Erreur inattendue. Réessaie.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.watch<AdminSession>();
    final theme = Theme.of(context);
    final Widget form = switch (s.step) {
      AdminStep.signedOut || AdminStep.admin => _passwordForm(s),
      AdminStep.mfaCode => _codeForm(s, enroll: false),
      AdminStep.mfaEnroll => _codeForm(s, enroll: true),
      AdminStep.setup => _setupForm(s),
    };
    return PopScope(
      onPopInvokedWithResult: (didPop, _) {
        if (didPop && !s.isAdmin) s.cancel();
      },
      child: Scaffold(
        appBar: AppBar(title: const Text('Connexion')),
        body: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(
                    Icons.admin_panel_settings_outlined,
                    size: 48,
                    color: theme.colorScheme.primary,
                  ),
                  const SizedBox(height: 16),
                  form,
                  if (_error != null) ...[
                    const SizedBox(height: 16),
                    Text(
                      _error!,
                      style: TextStyle(color: theme.colorScheme.error),
                      textAlign: TextAlign.center,
                    ),
                  ],
                  if (_busy) ...[
                    const SizedBox(height: 16),
                    const Center(child: CircularProgressIndicator()),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _passwordForm(AdminSession s) => AutofillGroup(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _mail,
          autofillHints: const [AutofillHints.email],
          keyboardType: TextInputType.emailAddress,
          decoration: const InputDecoration(labelText: 'Courriel'),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _pass,
          obscureText: true,
          autofillHints: const [AutofillHints.password],
          decoration: const InputDecoration(labelText: 'Mot de passe'),
          onSubmitted: (_) =>
              _busy ? null : _run(() => s.signIn(_mail.text, _pass.text)),
        ),
        const SizedBox(height: 20),
        FilledButton(
          onPressed: _busy
              ? null
              : () => _run(() => s.signIn(_mail.text, _pass.text)),
          child: const Text('Continuer'),
        ),
      ],
    ),
  );

  Widget _codeForm(AdminSession s, {required bool enroll}) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (enroll) ...[
          Text(
            'Protège ce compte avec une app d\'authentification (Google Authenticator, 1Password, Authy…).',
            style: theme.textTheme.bodyMedium,
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 16),
          if (s.enrollUri != null)
            Center(
              child: Container(
                color: Colors.white,
                padding: const EdgeInsets.all(12),
                child: QrImageView(data: s.enrollUri!, size: 200),
              ),
            ),
          if (s.enrollSecret != null) ...[
            const SizedBox(height: 12),
            SelectableText(
              'Clé à saisir à la main : ${s.enrollSecret}',
              textAlign: TextAlign.center,
            ),
            TextButton.icon(
              onPressed: () =>
                  Clipboard.setData(ClipboardData(text: s.enrollSecret!)),
              icon: const Icon(Icons.copy_rounded),
              label: const Text('Copier la clé'),
            ),
          ],
          const SizedBox(height: 8),
        ] else
          Text(
            'Code à 6 chiffres de ton app d\'authentification',
            style: theme.textTheme.bodyMedium,
            textAlign: TextAlign.center,
          ),
        const SizedBox(height: 12),
        TextField(
          controller: _code,
          keyboardType: TextInputType.number,
          autofillHints: const [AutofillHints.oneTimeCode],
          maxLength: 6,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(labelText: 'Code'),
          onSubmitted: (_) =>
              _busy ? null : _run(() => s.verifyCode(_code.text)),
        ),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: _busy ? null : () => _run(() => s.verifyCode(_code.text)),
          child: const Text('Vérifier'),
        ),
      ],
    );
  }

  Widget _setupForm(AdminSession s) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const Text(
        'Initialisation de l\'administrateur\n\n'
        'Ce compte deviendra le seul administrateur de Canalix. '
        'L\'opération ne peut être faite qu\'une fois ; elle se verrouille ensuite.',
        textAlign: TextAlign.center,
      ),
      const SizedBox(height: 20),
      FilledButton(
        onPressed: _busy ? null : () => _run(s.initialize),
        child: const Text('Initialiser'),
      ),
      TextButton(
        onPressed: _busy ? null : () => s.cancel(),
        child: const Text('Annuler'),
      ),
    ],
  );
}
