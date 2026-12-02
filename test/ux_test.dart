import 'package:flutter_test/flutter_test.dart';
import 'package:streamflow/models/models.dart';
import 'package:streamflow/state/app_state.dart';
import 'package:streamflow/state/settings.dart';
import 'package:streamflow/ui/search_screen.dart';

Channel ch(String id, String name, String group, [ContentType t = ContentType.live]) =>
    Channel(id: id, name: name, url: 'http://x/$id', group: group, type: t);

void main() {
  test('pays d\'une categorie', () {
    expect(AppState.countryOf('FR | Sport'), 'FR');
    expect(AppState.countryOf('CA: TVA'), 'CA');
    expect(AppState.countryOf('[UK] News'), 'UK');
    expect(AppState.countryOf('|AR| Deportes'), 'AR');
    expect(AppState.countryOf('US - News'), 'US');
    expect(AppState.countryOf('VOD | Action'), isNull);
    expect(AppState.countryOf('Sport'), isNull);
    expect(AppState.countryOf('France 2'), isNull);
  });

  test('categories et pays epingles en premier, ordre garde', () {
    final app = AppState(Settings());
    app.catalog = Catalog.fromChannels([
      ch('1', 'TF1', 'FR | Général'),
      ch('2', 'CNN', 'US | News'),
      ch('3', 'TVA', 'CA | Québec'),
      ch('4', 'RDS', 'CA | Sport'),
      ch('5', 'BFM', 'FR | Info'),
    ]);
    expect(app.groupsFor(ContentType.live).first, 'FR | Général');
    app.pinnedGroups = {AppState.countryKey(ContentType.live, 'CA')};
    expect(app.groupsFor(ContentType.live), ['CA | Québec', 'CA | Sport', 'FR | Général', 'US | News', 'FR | Info']);
    app.pinnedGroups = {AppState.groupKey(ContentType.live, 'US | News')};
    expect(app.groupsFor(ContentType.live).first, 'US | News');
    expect(app.countriesFor(ContentType.live).first.$2, 2);
  });

  test('recherche globale : accents, plusieurs mots, types', () {
    final app = AppState(Settings());
    app.catalog = Catalog.fromChannels([
      ch('1', 'TVA Sports', 'CA | Sport'),
      ch('2', 'Télé-Québec', 'CA | Général'),
      ch('m1', 'Le Match', 'Films', ContentType.movie),
      ch('s1', 'Hockey Night', 'Séries', ContentType.series),
    ]);
    expect(foldText('Télé-Québec'), 'tele-quebec');
    var r = searchAll(app, 'quebec tele');
    expect(r.live.map((c) => c.id), ['2']);
    r = searchAll(app, 'match');
    expect(r.movies.single.id, 'm1');
    expect(searchAll(app, 'a').isEmpty, isTrue);
  });
}
