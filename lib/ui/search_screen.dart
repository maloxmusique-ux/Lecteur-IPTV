import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../l10n/i18n.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import 'navigation.dart';
import 'programme_sheet.dart';
import 'widgets/channel_logo.dart';

/// Texte sans accents ni majuscules, pour chercher « emission » ou « Émission ».
String foldText(String s) {
  const from = 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿœæ';
  const to = 'aaaaaaceeeeiiiinooooouuuuyyoa';
  final b = StringBuffer();
  for (final ch in s.toLowerCase().runes) {
    final c = String.fromCharCode(ch);
    final i = from.indexOf(c);
    b.write(i < 0 ? c : to[i]);
  }
  return b.toString();
}

/// Resultats d'une recherche globale.
class SearchResults {
  final List<Channel> live, movies, series;
  final List<(Channel, Programme)> shows;
  const SearchResults(this.live, this.movies, this.series, this.shows);
  static const empty = SearchResults([], [], [], []);
  bool get isEmpty => live.isEmpty && movies.isEmpty && series.isEmpty && shows.isEmpty;
}

/// Cherche dans les chaines, films, series et le guide (maintenant et 24 h).
/// Chaque mot doit apparaitre (dans n'importe quel ordre).
SearchResults searchAll(AppState app, String query, {int nowMs = 0, int limit = 60}) {
  final words = foldText(query).split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
  if (words.isEmpty || query.trim().length < 2) return SearchResults.empty;
  bool hit(String text) {
    final f = foldText(text);
    return words.every(f.contains);
  }

  List<Channel> find(ContentType t) =>
      app.visibleItems(t).where((c) => hit(c.name)).take(limit).toList();

  final now = nowMs == 0 ? DateTime.now().millisecondsSinceEpoch : nowMs;
  final until = now + const Duration(hours: 24).inMilliseconds;
  final shows = <(Channel, Programme)>[];
  if (!app.epg.isEmpty) {
    for (final c in app.visibleItems(ContentType.live)) {
      final list = app.epg.forChannel(c);
      if (list == null) continue;
      for (final p in list) {
        if (p.stop <= now) continue;
        if (p.start > until) break;
        if (hit(p.title)) shows.add((c, p));
      }
      if (shows.length >= limit * 3) break;
    }
    shows.sort((a, b) => a.$2.start.compareTo(b.$2.start));
  }
  return SearchResults(find(ContentType.live), find(ContentType.movie),
      find(ContentType.series), shows.take(limit).toList());
}

class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key});

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  final _ctrl = TextEditingController();
  Timer? _debounce;
  SearchResults _r = SearchResults.empty;

  @override
  void dispose() {
    _debounce?.cancel();
    _ctrl.dispose();
    super.dispose();
  }

  void _changed(String q) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 250), () {
      if (!mounted) return;
      setState(() => _r = searchAll(context.read<AppState>(), q));
    });
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final theme = Theme.of(context);
    final now = DateTime.now().millisecondsSinceEpoch;
    Widget header(String t, int n) => Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
          child: Text('$t ($n)', style: theme.textTheme.titleSmall),
        );
    Widget item(Channel c, List<Channel> queue, {String? sub}) => ListTile(
          leading: ChannelLogo(url: c.logo, name: c.name, width: 48, height: 36),
          title: Text(c.name, maxLines: 1, overflow: TextOverflow.ellipsis),
          subtitle: sub == null ? null : Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis),
          onTap: () => openItem(context, c, queue),
        );
    final r = _r;
    return Scaffold(
      appBar: AppBar(
        title: TextField(
          controller: _ctrl,
          autofocus: true,
          textInputAction: TextInputAction.search,
          decoration: InputDecoration(
            hintText: tr('search.hint'),
            border: InputBorder.none,
          ),
          onChanged: _changed,
        ),
        actions: [
          if (_ctrl.text.isNotEmpty)
            IconButton(
              tooltip: tr('common.cancel'),
              icon: const Icon(Icons.close_rounded),
              onPressed: () {
                _ctrl.clear();
                setState(() => _r = SearchResults.empty);
              },
            ),
        ],
      ),
      body: _ctrl.text.trim().length < 2
          ? Center(child: Text(tr('search.empty'), style: theme.textTheme.bodyMedium))
          : r.isEmpty
              ? Center(child: Text(tr('common.noResults')))
              : ListView(
                  children: [
                    if (r.live.isNotEmpty) ...[
                      header(tr('search.channels'), r.live.length),
                      for (final c in r.live)
                        item(c, r.live,
                            sub: app.epg.isEmpty ? null : app.epg.nowNext(c).$1?.title),
                    ],
                    if (r.shows.isNotEmpty) ...[
                      header(tr('search.shows'), r.shows.length),
                      for (final (c, p) in r.shows)
                        ListTile(
                          leading: ChannelLogo(url: c.logo, name: c.name, width: 48, height: 36),
                          title: Text(p.title, maxLines: 1, overflow: TextOverflow.ellipsis),
                          subtitle: Text(
                              p.start <= now
                                  ? tr('search.onNow', [c.name])
                                  : tr('search.later', [
                                      '${dayLabel(DateTime.fromMillisecondsSinceEpoch(p.start))} ${hm(p.start)}',
                                      c.name
                                    ]),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis),
                          trailing: p.start <= now
                              ? const Icon(Icons.play_circle_fill_rounded)
                              : const Icon(Icons.notifications_none_rounded),
                          onTap: () => p.start <= now
                              ? openItem(context, c, [c])
                              : showProgrammeSheet(context, c, p),
                        ),
                    ],
                    if (r.movies.isNotEmpty) ...[
                      header(tr('search.movies'), r.movies.length),
                      for (final c in r.movies) item(c, [c]),
                    ],
                    if (r.series.isNotEmpty) ...[
                      header(tr('search.series'), r.series.length),
                      for (final c in r.series) item(c, [c]),
                    ],
                    const SizedBox(height: 24),
                  ],
                ),
    );
  }
}
