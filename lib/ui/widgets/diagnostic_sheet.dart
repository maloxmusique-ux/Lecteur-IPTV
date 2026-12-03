import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../../l10n/i18n.dart';
import '../../player/diagnostics.dart';
import '../../player/player_engine.dart';

/// Lance le diagnostic du flux en cours et montre le resultat.
Future<void> showDiagnosticSheet(BuildContext context) {
  final engine = context.read<PlayerEngine>();
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => _DiagnosticSheet(engine: engine),
  );
}

class _DiagnosticSheet extends StatefulWidget {
  final PlayerEngine engine;
  const _DiagnosticSheet({required this.engine});

  @override
  State<_DiagnosticSheet> createState() => _DiagnosticSheetState();
}

class _DiagnosticSheetState extends State<_DiagnosticSheet> {
  DiagReport? _report;

  @override
  void initState() {
    super.initState();
    widget.engine.diagnose().then((r) {
      if (mounted) setState(() => _report = r);
    });
  }

  static (IconData, Color) _look(DiagLevel l) => switch (l) {
        DiagLevel.ok => (Icons.check_circle_rounded, Colors.green),
        DiagLevel.info => (Icons.info_outline_rounded, Colors.blueGrey),
        DiagLevel.warn => (Icons.warning_amber_rounded, Colors.orange),
        DiagLevel.error => (Icons.error_outline_rounded, Colors.redAccent),
      };

  @override
  Widget build(BuildContext context) {
    final r = _report;
    final theme = Theme.of(context);
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(tr('diag.title'), style: theme.textTheme.titleLarge),
            const SizedBox(height: 4),
            Text(tr('diag.privacy'),
                style: theme.textTheme.bodySmall
                    ?.copyWith(color: theme.colorScheme.onSurfaceVariant)),
            const SizedBox(height: 16),
            if (r == null)
              Row(children: [
                const SizedBox(
                    width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)),
                const SizedBox(width: 12),
                Expanded(child: Text(tr('diag.running'))),
              ])
            else ...[
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.5),
                child: ListView(
                  shrinkWrap: true,
                  children: [
                    if (r.verdict != DiagVerdict.none)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        leading: const Icon(Icons.lightbulb_outline_rounded),
                        title: Text(tr('diag.verdict.${r.verdict.name}'),
                            style: const TextStyle(fontWeight: FontWeight.w600)),
                      ),
                    if (r.level.index <= DiagLevel.info.index)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        leading: const Icon(Icons.check_circle_rounded, color: Colors.green),
                        title: Text(tr('diag.allGood')),
                      ),
                    for (final f in r.findings)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        leading: Icon(_look(f.level).$1, color: _look(f.level).$2),
                        title: Text(tr(f.key, f.args)),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              FilledButton.tonalIcon(
                icon: const Icon(Icons.copy_rounded),
                label: Text(tr('diag.copy')),
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: r.toText(tr)));
                  if (context.mounted) {
                    ScaffoldMessenger.of(context)
                        .showSnackBar(SnackBar(content: Text(tr('diag.copied'))));
                  }
                },
              ),
            ],
          ],
        ),
      ),
    );
  }
}
