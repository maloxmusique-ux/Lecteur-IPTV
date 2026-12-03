import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Toutes les cles utilisees existent, en 4 langues non vides, avec les
/// memes {0} {1}. Meme chose pour la tele (francais, anglais).
void main() {
  final src = File('lib/l10n/strings.dart').readAsStringSync();
  final entry = RegExp(r"^\s*'([a-zA-Z0-9_.]+)':\s*\[(.*?)\],\s*$", multiLine: true, dotAll: true);
  final str = RegExp(r"'((?:[^'\\]|\\.)*)'");
  final ph = RegExp(r'\{\d\}');

  test('4 langues, aucune vide, memes parametres', () {
    final problems = <String>[];
    var n = 0;
    for (final m in entry.allMatches(src)) {
      n++;
      final items = str.allMatches(m[2]!).map((x) => x[1]!).toList();
      if (items.length != 4) problems.add('${m[1]} : ${items.length} langues');
      if (items.any((x) => x.trim().isEmpty)) problems.add('${m[1]} : texte vide');
      final p0 = ph.allMatches(items.first).map((x) => x[0]).toSet();
      for (final it in items.skip(1)) {
        if (!ph.allMatches(it).map((x) => x[0]).toSet().containsAll(p0) ||
            !p0.containsAll(ph.allMatches(it).map((x) => x[0]))) {
          problems.add('${m[1]} : parametres differents');
        }
      }
    }
    expect(n, greaterThan(500));
    expect(problems, isEmpty);
  });

  test('chaque tr(\'cle\') du code existe', () {
    final keys = entry.allMatches(src).map((m) => m[1]).toSet();
    final used = <String>{};
    for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
      if (!f.path.endsWith('.dart')) continue;
      used.addAll(RegExp(r"tr\(\s*'([a-zA-Z0-9_.]+)'").allMatches(f.readAsStringSync()).map((m) => m[1]!));
    }
    expect(used.where((u) => !keys.contains(u)).toList(), isEmpty);
  });

  test('tele : memes cles en francais et en anglais', () {
    final tv = File('tv/js/i18n.js').readAsStringSync();
    final fr = tv.substring(tv.indexOf('fr: {'), tv.indexOf('en: {'));
    final en = tv.substring(tv.indexOf('en: {'));
    Set<String> keysOf(String s) =>
        RegExp(r"'([a-zA-Z0-9_.]+)':").allMatches(s).map((m) => m[1]!).toSet();
    expect(keysOf(fr).difference(keysOf(en)), isEmpty);
    expect(keysOf(en).difference(keysOf(fr)), isEmpty);
  });
}
