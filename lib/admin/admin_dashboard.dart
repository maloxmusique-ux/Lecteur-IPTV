import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../config/brand.dart';
import 'admin_session.dart';

/// Tableau de bord de l'administrateur, integre a Canalix. Chaque donnee et
/// chaque action passe par la fonction serveur `admin`, qui verifie le compte
/// a chaque appel. Bouton « Télé » : retour a l'espace Canalix normal, sans
/// deconnexion.
class AdminDashboard extends StatelessWidget {
  const AdminDashboard({super.key});

  static const _tabs = [
    (Icons.insights_rounded, 'Vue d\'ensemble'),
    (Icons.devices_rounded, 'Appareils'),
    (Icons.payments_outlined, 'Stripe'),
    (Icons.storefront_outlined, 'Boutiques'),
    (Icons.card_giftcard_rounded, 'Codes'),
    (Icons.history_rounded, 'Journal'),
    (Icons.settings_suggest_outlined, 'Technique'),
  ];

  @override
  Widget build(BuildContext context) {
    final s = context.watch<AdminSession>();
    if (!s.isAdmin) {
      // Session fermee (deconnexion, revocation) : retour immediat.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) Navigator.of(context).maybePop();
      });
      return const Scaffold(body: SizedBox.shrink());
    }
    return DefaultTabController(
      length: _tabs.length,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Administration'),
          actions: [
            TextButton.icon(
              onPressed: () => Navigator.of(context).maybePop(),
              icon: const Icon(Icons.live_tv_rounded),
              label: const Text('Télé'),
            ),
            IconButton(
              tooltip: 'Se déconnecter',
              icon: const Icon(Icons.logout_rounded),
              onPressed: () async {
                final ok = await _confirm(
                  context,
                  'Se déconnecter ?',
                  'Toutes les sessions administrateur seront fermées, sur tous les appareils.',
                );
                if (ok) await s.signOut();
              },
            ),
          ],
          bottom: TabBar(
            isScrollable: true,
            tabAlignment: TabAlignment.start,
            tabs: [for (final t in _tabs) Tab(icon: Icon(t.$1), text: t.$2)],
          ),
        ),
        body: const TabBarView(
          children: [
            _Overview(),
            _Devices(),
            _Payments(),
            _Store(),
            _Codes(),
            _Audit(),
            _Tech(),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------- Outils

String _date(Object? iso, {bool time = false}) {
  if (iso == null) return '-';
  final d = DateTime.tryParse('$iso')?.toLocal();
  if (d == null) return '-';
  String two(int n) => n.toString().padLeft(2, '0');
  final day = '${d.year}-${two(d.month)}-${two(d.day)}';
  return time ? '$day ${two(d.hour)}:${two(d.minute)}' : day;
}

String _money(Object? cents) => formatCad((cents as num? ?? 0).round());

Future<bool> _confirm(BuildContext context, String title, String text) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(title),
        content: Text(text),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Annuler'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Confirmer'),
          ),
        ],
      ),
    ) ==
    true;

void _toast(BuildContext context, String text) =>
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

/// Charge une action et affiche le resultat, avec erreur et rechargement.
class _Loader extends StatefulWidget {
  const _Loader({
    super.key,
    required this.action,
    required this.builder,
    this.body = const {},
  });
  final String action;
  final Map<String, Object?> body;
  final Widget Function(BuildContext, Map<String, dynamic>, VoidCallback reload)
  builder;

  @override
  State<_Loader> createState() => _LoaderState();
}

class _LoaderState extends State<_Loader> with AutomaticKeepAliveClientMixin {
  Future<Map<String, dynamic>>? _f;

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _f = _fetch();
  }

  @override
  void didUpdateWidget(_Loader old) {
    super.didUpdateWidget(old);
    if (old.body.toString() != widget.body.toString()) _load();
  }

  Future<Map<String, dynamic>> _fetch() =>
      context.read<AdminSession>().call(widget.action, widget.body);

  void _load() {
    final f = _fetch();
    if (mounted) {
      setState(() {
        _f = f;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return FutureBuilder<Map<String, dynamic>>(
      future: _f,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snap.hasError) {
          return Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('${snap.error}', textAlign: TextAlign.center),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: _load,
                  child: const Text('Réessayer'),
                ),
              ],
            ),
          );
        }
        return RefreshIndicator(
          onRefresh: () async => _load(),
          child: widget.builder(context, snap.data!, _load),
        );
      },
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value, {this.note});
  final String label;
  final String value;
  final String? note;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              value,
              style: t.textTheme.headlineSmall?.copyWith(
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              label,
              style: t.textTheme.bodySmall?.copyWith(
                color: t.colorScheme.onSurfaceVariant,
              ),
            ),
            if (note != null)
              Text(
                note!,
                style: t.textTheme.labelSmall?.copyWith(
                  color: t.colorScheme.onSurfaceVariant,
                ),
              ),
          ],
        ),
      ),
    );
  }
}

Widget _grid(List<Widget> cards) => LayoutBuilder(
  builder: (context, c) {
    final cols = (c.maxWidth / 190).floor().clamp(2, 6);
    return GridView.count(
      crossAxisCount: cols,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      childAspectRatio: 1.7,
      children: cards,
    );
  },
);

Widget _title(BuildContext context, String t) => Padding(
  padding: const EdgeInsets.fromLTRB(4, 20, 4, 8),
  child: Text(t, style: Theme.of(context).textTheme.titleMedium),
);

/// Liste paginee (page suivante / precedente) d'une action serveur.
class _Paged extends StatefulWidget {
  const _Paged({
    required this.action,
    required this.listKey,
    required this.row,
    this.extra = const {},
    this.header,
  });
  final String action;
  final String listKey;
  final Map<String, Object?> extra;
  final Widget Function(BuildContext, Map<String, dynamic>, VoidCallback reload)
  row;
  final Widget? header;

  @override
  State<_Paged> createState() => _PagedState();
}

class _PagedState extends State<_Paged> {
  int page = 0;
  static const size = 50;

  @override
  void didUpdateWidget(_Paged old) {
    super.didUpdateWidget(old);
    if (old.extra.toString() != widget.extra.toString()) page = 0;
  }

  @override
  Widget build(BuildContext context) => _Loader(
    action: widget.action,
    body: {...widget.extra, 'page': page, 'size': size},
    builder: (context, d, reload) {
      final items = ((d[widget.listKey] as List?) ?? const [])
          .cast<Map<String, dynamic>>();
      final total = (d['total'] as num?)?.toInt() ?? items.length;
      final pages = (total / size).ceil().clamp(1, 1 << 20);
      return ListView(
        padding: const EdgeInsets.all(12),
        children: [
          if (widget.header != null) widget.header!,
          if (items.isEmpty)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: Text('Rien pour le moment.')),
            ),
          for (final it in items) widget.row(context, it, reload),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              IconButton(
                onPressed: page > 0 ? () => setState(() => page--) : null,
                icon: const Icon(Icons.chevron_left_rounded),
              ),
              Text('Page ${page + 1} / $pages · $total'),
              IconButton(
                onPressed: page + 1 < pages
                    ? () => setState(() => page++)
                    : null,
                icon: const Icon(Icons.chevron_right_rounded),
              ),
            ],
          ),
        ],
      );
    },
  );
}

// ------------------------------------------------------- Vue d'ensemble

class _Overview extends StatelessWidget {
  const _Overview();

  @override
  Widget build(BuildContext context) => _Loader(
    action: 'stats',
    builder: (context, d, _) {
      String n(String k) => '${d[k] ?? 0}';
      final store = (d['store'] as Map?) ?? {};
      final plat = ((d['platforms'] as Map?) ?? {}).entries.toList()
        ..sort((a, b) => (b.value as num).compareTo(a.value as num));
      final revPlat = ((d['revenueByPlatform'] as Map?) ?? {}).entries.toList();
      return ListView(
        padding: const EdgeInsets.all(12),
        children: [
          _title(context, 'Utilisateurs et appareils'),
          _grid([
            _Stat('Appareils installés', n('devices')),
            _Stat('Actifs (30 jours)', n('devicesActive30d')),
            _Stat('Essais en cours', n('trials')),
            _Stat('Essais refusés (30 j)', n('trialsRefused30d')),
            _Stat('Appareils suspendus', n('suspended')),
          ]),
          _title(context, 'Abonnements'),
          _grid([
            _Stat('Accès actifs', n('active')),
            _Stat('Abonnés payants', n('paying')),
            _Stat('Renouvellement auto', n('renewing')),
            _Stat('Accès à vie', n('lifetime')),
            _Stat('Accès offerts', n('gifted')),
            _Stat('Expirés', n('expired')),
            _Stat('Codes utilisés', n('codesUsed')),
            _Stat('Achats Apple actifs', '${store['appleActive'] ?? 0}'),
            _Stat('Achats Google actifs', '${store['googleActive'] ?? 0}'),
          ]),
          _title(context, 'Revenus (Stripe, avant frais et taxes)'),
          _grid([
            _Stat('Ce mois-ci', _money(d['revenueMonth'])),
            _Stat('Cette année', _money(d['revenueYear'])),
            _Stat('Cumulés', _money(d['revenueTotal'])),
            _Stat('Ventes à vie', _money(d['revenueLifetime'])),
            _Stat('Remboursés', _money(d['refunds'])),
            _Stat(
              'Contestés',
              _money(d['disputed']),
              note: '${d['disputes'] ?? 0} contestation(s)',
            ),
            _Stat('Remboursements Apple', '${store['appleRefunded'] ?? 0}'),
            _Stat('Remboursements Google', '${store['googleRefunded'] ?? 0}'),
          ]),
          const Padding(
            padding: EdgeInsets.all(4),
            child: Text(
              'Les montants App Store et Google Play se lisent dans App Store Connect et la Play Console.',
            ),
          ),
          _title(context, 'Revenus Stripe par plateforme'),
          if (revPlat.isEmpty) const Text('Aucun paiement.'),
          for (final e in revPlat)
            ListTile(
              dense: true,
              title: Text('${e.key}'),
              trailing: Text(_money(e.value)),
            ),
          _title(context, 'Appareils par plateforme'),
          for (final e in plat)
            ListTile(
              dense: true,
              title: Text('${e.key}'),
              trailing: Text('${e.value}'),
            ),
        ],
      );
    },
  );
}

// -------------------------------------------------------------- Appareils

class _Devices extends StatefulWidget {
  const _Devices();
  @override
  State<_Devices> createState() => _DevicesState();
}

class _DevicesState extends State<_Devices> {
  String search = '';
  String filter = '';
  final _q = TextEditingController();

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  static String state(Map<String, dynamic> d) {
    if (d['suspended_at'] != null) return 'Suspendu';
    final st = d['status'];
    if (st == null) {
      final trial = DateTime.tryParse('${d['trial_ends_at']}');
      return trial != null && trial.isAfter(DateTime.now())
          ? 'Essai'
          : 'Essai terminé';
    }
    if (st == 'expired') return 'Expiré';
    final src = switch (d['source']) {
      'gift' => 'offert',
      'stripe' => 'Stripe',
      'apple' => 'Apple',
      'google' => 'Google',
      _ => '',
    };
    return d['plan'] == 'lifetime'
        ? 'À vie ($src)'
        : 'Actif ($src) jusqu\'au ${_date(d['expires_at'])}';
  }

  @override
  Widget build(BuildContext context) {
    return _Paged(
      action: 'devices',
      listKey: 'devices',
      extra: {'search': search, 'filter': filter},
      header: Column(
        children: [
          TextField(
            controller: _q,
            decoration: InputDecoration(
              labelText: 'Rechercher un identifiant d\'appareil',
              suffixIcon: IconButton(
                icon: const Icon(Icons.search_rounded),
                onPressed: () => setState(() => search = _q.text),
              ),
            ),
            onSubmitted: (v) => setState(() => search = v),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: [
              for (final f in const [
                ('', 'Tous'),
                ('paid', 'Payants'),
                ('gift', 'Offerts'),
                ('expired', 'Expirés'),
                ('suspended', 'Suspendus'),
              ])
                ChoiceChip(
                  label: Text(f.$2),
                  selected: filter == f.$1,
                  onSelected: (_) => setState(() => filter = f.$1),
                ),
            ],
          ),
          const SizedBox(height: 8),
        ],
      ),
      row: (context, d, reload) => Card(
        child: ListTile(
          title: Text(
            '${d['mac']}',
            style: const TextStyle(fontFamily: 'monospace'),
          ),
          subtitle: Text(
            '${d['platform'] ?? '-'} · ${state(d)} · installé le ${_date(d['installed_at'])}',
          ),
          trailing: const Icon(Icons.chevron_right_rounded),
          onTap: () async {
            await Navigator.of(context).push(
              MaterialPageRoute(
                builder: (_) => _DeviceScreen(mac: '${d['mac']}'),
              ),
            );
            reload();
          },
        ),
      ),
    );
  }
}

/// Historique et actions d'un appareil.
class _DeviceScreen extends StatefulWidget {
  const _DeviceScreen({required this.mac});
  final String mac;
  @override
  State<_DeviceScreen> createState() => _DeviceScreenState();
}

class _DeviceScreenState extends State<_DeviceScreen> {
  int _version = 0;
  bool _busy = false;

  Future<void> _act(
    String action,
    Map<String, Object?> body,
    String done,
  ) async {
    if (_busy) return; // un seul envoi meme en cas de double appui
    setState(() => _busy = true);
    try {
      final r = await context.read<AdminSession>().call(action, body);
      if (!mounted) return;
      _toast(context, r['warning'] as String? ?? done);
      setState(() => _version++);
    } on AdminError catch (e) {
      if (mounted) _toast(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _grant() async {
    int months = 1;
    final note = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => StatefulBuilder(
        builder: (c, set) => AlertDialog(
          title: const Text('Activer un accès offert'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<int>(
                initialValue: months,
                decoration: const InputDecoration(labelText: 'Durée'),
                items: const [
                  DropdownMenuItem(value: 1, child: Text('1 mois')),
                  DropdownMenuItem(value: 3, child: Text('3 mois')),
                  DropdownMenuItem(value: 6, child: Text('6 mois')),
                  DropdownMenuItem(value: 12, child: Text('12 mois')),
                  DropdownMenuItem(value: 0, child: Text('À vie')),
                ],
                onChanged: (v) => set(() => months = v ?? 1),
              ),
              TextField(
                controller: note,
                decoration: const InputDecoration(
                  labelText: 'Note (facultatif)',
                ),
              ),
              const SizedBox(height: 8),
              const Text(
                'S\'ajoute à un accès offert en cours. Un accès payant ou à vie n\'est jamais remplacé.',
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Annuler'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(c, true),
              child: const Text('Activer'),
            ),
          ],
        ),
      ),
    );
    if (ok == true) {
      await _act('grant', {
        'mac': widget.mac,
        'months': months,
        'note': note.text,
      }, 'Accès activé.');
    }
  }

  Future<void> _expiry() async {
    final d = await showDatePicker(
      context: context,
      firstDate: DateTime.now().subtract(const Duration(days: 1)),
      lastDate: DateTime.now().add(const Duration(days: 3650)),
      initialDate: DateTime.now().add(const Duration(days: 30)),
    );
    if (d != null) {
      await _act('setExpiry', {
        'mac': widget.mac,
        'date': d.toUtc().toIso8601String(),
      }, 'Date changée.');
    }
  }

  Future<void> _transfer() async {
    final to = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Transférer la licence'),
        content: TextField(
          controller: to,
          textCapitalization: TextCapitalization.characters,
          decoration: const InputDecoration(
            labelText: 'Identifiant du nouvel appareil',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('Annuler'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Transférer'),
          ),
        ],
      ),
    );
    if (ok == true) {
      await _act('transfer', {
        'from': widget.mac,
        'to': to.text.trim().toUpperCase(),
      }, 'Licence transférée.');
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.mac)),
      body: _Loader(
        key: ValueKey(_version),
        action: 'history',
        body: {'mac': widget.mac, 'v': _version},
        builder: (context, h, _) {
          final dev = (h['device'] as Map?) ?? {};
          final lic = h['license'] as Map?;
          List<Map> list(String k) => ((h[k] as List?) ?? const []).cast<Map>();
          return ListView(
            padding: const EdgeInsets.all(12),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Système : ${dev['platform'] ?? '-'}'),
                      Text(
                        'Installé le ${_date(dev['created_at'])} · vu le ${_date(dev['last_seen_at'])}',
                      ),
                      Text('Essai jusqu\'au ${_date(dev['trial_ends_at'])}'),
                      if (dev['suspended_at'] != null)
                        Text(
                          'Suspendu le ${_date(dev['suspended_at'])} (identifiant vu sur trop de réseaux)',
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      const Divider(),
                      Text(
                        lic == null
                            ? 'Aucune licence'
                            : 'Licence : ${lic['plan']} · ${lic['status']} · source ${lic['source']}'
                                  '${lic['expires_at'] != null ? ' · jusqu\'au ${_date(lic['expires_at'])}' : ''}'
                                  '${lic['auto_renew'] == true ? ' · renouvellement auto' : ''}',
                      ),
                      if (lic?['note'] != null) Text('Note : ${lic!['note']}'),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  FilledButton.tonalIcon(
                    onPressed: _busy ? null : _grant,
                    icon: const Icon(Icons.add_rounded),
                    label: const Text('Activer'),
                  ),
                  if (lic?['source'] == 'gift')
                    OutlinedButton.icon(
                      onPressed: _busy ? null : _expiry,
                      icon: const Icon(Icons.event_rounded),
                      label: const Text('Changer la date'),
                    ),
                  if (lic != null &&
                      lic['source'] != 'apple' &&
                      lic['source'] != 'google')
                    OutlinedButton.icon(
                      onPressed: _busy ? null : _transfer,
                      icon: const Icon(Icons.swap_horiz_rounded),
                      label: const Text('Transférer'),
                    ),
                  if (lic != null && lic['status'] != 'expired')
                    OutlinedButton.icon(
                      onPressed: _busy
                          ? null
                          : () async {
                              if (await _confirm(
                                context,
                                'Retirer l\'accès ?',
                                'Un abonnement Stripe est arrêté tout de suite (plus aucun prélèvement). Un achat de boutique ne peut pas être retiré ici.',
                              )) {
                                await _act('revoke', {
                                  'mac': widget.mac,
                                }, 'Accès retiré.');
                              }
                            },
                      icon: const Icon(Icons.block_rounded),
                      label: const Text('Retirer'),
                    ),
                  if (dev['suspended_at'] != null)
                    OutlinedButton.icon(
                      onPressed: _busy
                          ? null
                          : () async {
                              if (await _confirm(
                                context,
                                'Lever la suspension ?',
                                'Fais-le seulement si le client confirme qu\'il n\'utilise qu\'une seule télé.',
                              )) {
                                await _act('unsuspend', {
                                  'mac': widget.mac,
                                }, 'Suspension levée.');
                              }
                            },
                      icon: const Icon(Icons.lock_open_rounded),
                      label: const Text('Lever la suspension'),
                    ),
                ],
              ),
              _title(context, 'Paiements Stripe'),
              if (list('payments').isEmpty) const Text('Aucun.'),
              for (final p in list('payments'))
                ListTile(
                  dense: true,
                  title: Text('${p['plan']} · ${_money(p['amount_cents'])}'),
                  subtitle: Text(_date(p['created_at'], time: true)),
                ),
              _title(context, 'Achats boutique'),
              if (list('store').isEmpty) const Text('Aucun.'),
              for (final p in list('store'))
                ListTile(
                  dense: true,
                  title: Text(
                    '${p['store']} · ${p['product_id']}${p['revoked'] == true ? ' · remboursé' : ''}',
                  ),
                  subtitle: Text(
                    'Jusqu\'au ${_date(p['expires_at'])} · ${p['environment'] ?? ''}',
                  ),
                ),
              _title(context, 'Codes utilisés'),
              if (list('codes').isEmpty) const Text('Aucun.'),
              for (final c in list('codes'))
                ListTile(
                  dense: true,
                  title: Text('${c['code']}'),
                  subtitle: Text(_date(c['created_at'])),
                ),
              _title(context, 'Actions de l\'administrateur'),
              if (list('actions').isEmpty) const Text('Aucune.'),
              for (final a in list('actions'))
                ListTile(
                  dense: true,
                  title: Text('${a['action']}'),
                  subtitle: Text(
                    '${_date(a['created_at'], time: true)} · ${a['detail'] ?? ''}',
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

// ---------------------------------------------------------- Paiements

class _Payments extends StatelessWidget {
  const _Payments();
  @override
  Widget build(BuildContext context) => _Paged(
    action: 'payments',
    listKey: 'payments',
    row: (context, p, _) => ListTile(
      title: Text('${p['plan']} · ${_money(p['amount_cents'])}'),
      subtitle: Text('${p['mac']} · ${_date(p['created_at'], time: true)}'),
    ),
  );
}

class _Store extends StatefulWidget {
  const _Store();
  @override
  State<_Store> createState() => _StoreState();
}

class _StoreState extends State<_Store> {
  String store = '';
  @override
  Widget build(BuildContext context) => _Paged(
    action: 'store',
    listKey: 'purchases',
    extra: {'store': store},
    header: Wrap(
      spacing: 8,
      children: [
        for (final f in const [
          ('', 'Toutes'),
          ('apple', 'App Store'),
          ('google', 'Google Play'),
        ])
          ChoiceChip(
            label: Text(f.$2),
            selected: store == f.$1,
            onSelected: (_) => setState(() => store = f.$1),
          ),
      ],
    ),
    row: (context, p, _) => ListTile(
      title: Text(
        '${p['store']} · ${p['plan']}${p['revoked'] == true ? ' · remboursé ou retiré' : ''}',
      ),
      subtitle: Text(
        '${p['mac'] ?? '-'} · jusqu\'au ${_date(p['expires_at'])} · ${p['environment'] ?? ''}',
      ),
    ),
  );
}

// --------------------------------------------------------------- Codes

class _Codes extends StatefulWidget {
  const _Codes();
  @override
  State<_Codes> createState() => _CodesState();
}

class _CodesState extends State<_Codes> {
  int months = 1, count = 1, uses = 1;
  final _note = TextEditingController();
  List<String> created = [];
  int _v = 0;
  bool _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final r = await context.read<AdminSession>().call('createCodes', {
        'months': months,
        'count': count,
        'maxUses': uses,
        'note': _note.text,
      });
      setState(() {
        created = ((r['codes'] as List?) ?? const []).cast<String>();
        _v++;
      });
    } on AdminError catch (e) {
      if (mounted) _toast(context, e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    Widget num(String label, int value, int max, ValueChanged<int> on) =>
        SizedBox(
          width: 150,
          child: TextFormField(
            initialValue: '$value',
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: InputDecoration(labelText: label),
            onChanged: (v) => on((int.tryParse(v) ?? 1).clamp(1, max)),
          ),
        );
    return _Loader(
      key: ValueKey(_v),
      action: 'listCodes',
      builder: (context, d, reload) {
        final codes = ((d['codes'] as List?) ?? const [])
            .cast<Map<String, dynamic>>();
        return ListView(
          padding: const EdgeInsets.all(12),
          children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Créer des codes cadeaux',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.end,
                      children: [
                        SizedBox(
                          width: 150,
                          child: DropdownButtonFormField<int>(
                            initialValue: months,
                            decoration: const InputDecoration(
                              labelText: 'Durée',
                            ),
                            items: const [
                              DropdownMenuItem(value: 1, child: Text('1 mois')),
                              DropdownMenuItem(value: 3, child: Text('3 mois')),
                              DropdownMenuItem(value: 6, child: Text('6 mois')),
                              DropdownMenuItem(
                                value: 12,
                                child: Text('12 mois'),
                              ),
                              DropdownMenuItem(value: 0, child: Text('À vie')),
                            ],
                            onChanged: (v) => months = v ?? 1,
                          ),
                        ),
                        num('Nombre de codes', count, 50, (v) => count = v),
                        num('Personnes par code', uses, 1000, (v) => uses = v),
                        SizedBox(
                          width: 220,
                          child: TextField(
                            controller: _note,
                            decoration: const InputDecoration(
                              labelText: 'Note (promotion)',
                            ),
                          ),
                        ),
                        FilledButton(
                          onPressed: _busy ? null : _create,
                          child: const Text('Créer'),
                        ),
                      ],
                    ),
                    if (created.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      SelectableText(
                        created.join('\n'),
                        style: const TextStyle(fontFamily: 'monospace'),
                      ),
                      TextButton.icon(
                        onPressed: () => Clipboard.setData(
                          ClipboardData(text: created.join('\n')),
                        ),
                        icon: const Icon(Icons.copy_rounded),
                        label: const Text('Copier'),
                      ),
                    ],
                  ],
                ),
              ),
            ),
            _title(context, 'Codes existants (300 derniers)'),
            for (final c in codes)
              ListTile(
                title: Text(
                  '${c['pretty']}',
                  style: const TextStyle(fontFamily: 'monospace'),
                ),
                subtitle: Text(
                  '${c['months'] == 0 ? 'À vie' : '${c['months']} mois'} · ${c['uses']}/${c['max_uses']} utilisé(s)'
                  '${c['disabled'] == true ? ' · désactivé' : ''}${c['note'] != null ? ' · ${c['note']}' : ''}',
                ),
                trailing: c['disabled'] == true
                    ? null
                    : TextButton(
                        onPressed: () async {
                          if (!await _confirm(
                            context,
                            'Désactiver ce code ?',
                            'Il ne pourra plus être utilisé.',
                          )) {
                            return;
                          }
                          if (!context.mounted) return;
                          try {
                            await context.read<AdminSession>().call(
                              'disableCode',
                              {'code': c['code']},
                            );
                            reload();
                          } on AdminError catch (e) {
                            if (context.mounted) _toast(context, e.message);
                          }
                        },
                        child: const Text('Désactiver'),
                      ),
              ),
          ],
        );
      },
    );
  }
}

// -------------------------------------------------------------- Journal

class _Audit extends StatelessWidget {
  const _Audit();
  static const _labels = {
    'login': 'Connexion administrateur',
    'logout': 'Déconnexion (toutes les sessions)',
    'admin_refused': 'Accès administrateur refusé',
    'admin_initialized': 'Administrateur initialisé',
    'admin_init_refused': 'Nouvelle initialisation refusée',
    'admin_recovered': 'Administrateur remplacé (récupération)',
    'grant': 'Accès activé',
    'setExpiry': 'Date changée',
    'revoke': 'Accès retiré',
    'transfer': 'Licence transférée',
    'transfer_stripe_pending': 'Transfert : Stripe à mettre à jour',
    'createCodes': 'Codes créés',
    'disableCode': 'Code désactivé',
    'suspend': 'Appareil suspendu (copie probable)',
    'unsuspend': 'Suspension levée',
    'refund_kept_lifetime': 'Remboursement d\'un ancien paiement : accès à vie gardé',
    'refund_review': 'Remboursement à examiner (accès à vie gardé)',
  };

  @override
  Widget build(BuildContext context) => _Paged(
    action: 'audit',
    listKey: 'entries',
    row: (context, a, _) => ListTile(
      dense: true,
      title: Text(_labels[a['action']] ?? '${a['action']}'),
      subtitle: Text(
        '${_date(a['created_at'], time: true)}${a['target'] != null ? ' · ${a['target']}' : ''}'
        '${(a['detail'] is Map && (a['detail'] as Map).isNotEmpty) ? ' · ${a['detail']}' : ''}',
      ),
    ),
  );
}

// ------------------------------------------------------------ Technique

class _Tech extends StatelessWidget {
  const _Tech();
  @override
  Widget build(BuildContext context) => _Loader(
    action: 'tech',
    builder: (context, t, _) {
      final s = context.read<AdminSession>();
      final secrets = ((t['secrets'] as Map?) ?? {}).cast<String, dynamic>();
      const names = {
        'licensePrivateKey': 'Clé privée des licences',
        'licensePublicKey': 'Clé publique (contrôle)',
        'stripe': 'Stripe',
        'stripeWebhook': 'Webhook Stripe',
        'stripeLifetimePrice': 'Prix Stripe à vie (199,00 \$ CA)',
        'google': 'Google Play',
        'googleRtdn': 'Notifications Google',
        'adminEmail': 'Courriel d\'initialisation (ADMIN_EMAIL)',
      };
      final attempts = ((t['attempts'] as List?) ?? const []).cast<Map>();
      return ListView(
        padding: const EdgeInsets.all(12),
        children: [
          _title(context, 'Compte'),
          ListTile(
            title: const Text('Administrateur'),
            subtitle: Text(s.email ?? '-'),
          ),
          ListTile(
            title: const Text('Initialisé le'),
            subtitle: Text(_date(t['adminInitializedAt'], time: true)),
          ),
          if (t['adminRecoveredAt'] != null)
            ListTile(
              title: const Text('Remplacé (récupération) le'),
              subtitle: Text(_date(t['adminRecoveredAt'], time: true)),
            ),
          ListTile(
            title: const Text('Dernière connexion'),
            subtitle: Text(_date(t['lastLogin'], time: true)),
          ),
          if (!s.persisted)
            const ListTile(
              leading: Icon(Icons.warning_amber_rounded),
              title: Text(
                'Session gardée en mémoire seulement : le stockage sécurisé de cet appareil ne répond pas.',
              ),
            ),
          _title(context, 'Serveur'),
          ListTile(
            title: const Text('Heure du serveur'),
            subtitle: Text(_date(t['serverTime'], time: true)),
          ),
          ListTile(
            title: const Text('Clé de signature des licences'),
            subtitle: Text('${t['licenseKeyId'] ?? 'absente'}'),
          ),
          ListTile(
            title: const Text('Version de l\'app'),
            subtitle: Text(Brand.version),
          ),
          _title(
            context,
            'Configuration (présence seulement, jamais les valeurs)',
          ),
          for (final e in names.entries)
            ListTile(
              dense: true,
              leading: Icon(
                secrets[e.key] == true
                    ? Icons.check_circle_rounded
                    : Icons.radio_button_unchecked_rounded,
                color: secrets[e.key] == true
                    ? Colors.green
                    : Theme.of(context).colorScheme.error,
              ),
              title: Text(e.value),
            ),
          _title(context, 'Dernières tentatives d\'accès'),
          for (final a in attempts)
            ListTile(
              dense: true,
              title: Text(a['ok'] == true ? 'Acceptée' : 'Refusée'),
              subtitle: Text(_date(a['created_at'], time: true)),
            ),
        ],
      );
    },
  );
}
