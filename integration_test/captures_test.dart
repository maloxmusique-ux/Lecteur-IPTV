// Visite guidee pour les captures de la fiche App Store (simulateur, mode
// test, liste de demonstration). Chaque ligne « CAPTURE:nom » indique au
// script tool/captures.sh de prendre la capture de l'ecran affiche.
// Lancer : bash tool/captures.sh <id du simulateur> <prefixe>
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:streamflow/main.dart' as app;

Future<void> wait(WidgetTester t, int seconds) async {
  for (var i = 0; i < seconds * 4; i++) {
    await t.pump(const Duration(milliseconds: 250));
  }
}

Future<void> tapText(WidgetTester t, String text, {bool contains = false}) async {
  final f = contains ? find.textContaining(text) : find.text(text);
  for (var i = 0; i < 40 && f.evaluate().isEmpty; i++) {
    await t.pump(const Duration(milliseconds: 250));
  }
  await t.tap(f.first, warnIfMissed: false);
  await wait(t, 2);
}

Future<void> shot(WidgetTester t, String name) async {
  await wait(t, 2);
  // ignore: avoid_print
  print('CAPTURE:$name');
  await wait(t, 4);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('captures App Store', (t) async {
    app.main(const []);
    await wait(t, 6);
    if (find.byType(Checkbox).evaluate().isNotEmpty) {
      await t.tap(find.byType(Checkbox).first);
      await wait(t, 1);
      await tapText(t, 'Accepter et continuer');
    }
    if (find.text('Essayer avec la démonstration').evaluate().isNotEmpty) {
      await tapText(t, 'Essayer avec la démonstration');
      await wait(t, 6);
    }
    await tapText(t, 'TV en direct');
    await tapText(t, 'Toutes les catégories');
    final stars = find.byIcon(Icons.star_border_rounded);
    if (stars.evaluate().length >= 4) {
      await t.tap(stars.at(1), warnIfMissed: false);
      await wait(t, 1);
      await t.tap(find.byIcon(Icons.star_border_rounded).at(2), warnIfMissed: false);
      await wait(t, 1);
    }
    await shot(t, '2-chaines');
    await tapText(t, 'Big Buck Bunny', contains: true);
    await wait(t, 14);
    await shot(t, '3-lecture');
    await tapText(t, 'Accueil');
    await wait(t, 2);
    await shot(t, '1-accueil');
    await tapText(t, 'Guide');
    await wait(t, 3);
    await shot(t, '5-guide');
    await tapText(t, 'Accueil');
    await tapText(t, 'Réglages');
    await shot(t, '4-reglages');
  }, timeout: const Timeout(Duration(minutes: 5)));
}
