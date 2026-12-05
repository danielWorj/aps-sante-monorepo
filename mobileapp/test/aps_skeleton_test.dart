// Écrans squelettes : aucun débordement, où qu'ils soient placés.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:mobileapp/components/ui/aps_skeleton.dart';

void main() {
  testWidgets('squelettes : zone fixe, page qui défile, fiche', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: ApsSkeletonListe(nombre: 12))));
    await tester.pump(const Duration(milliseconds: 500));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: ListView(children: const [Text('Titre'), ApsSkeletonListe(nombre: 3, padding: EdgeInsets.zero)])),
    ));
    await tester.pump(const Duration(milliseconds: 500));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: ApsSkeletonFiche())));
    await tester.pump(const Duration(milliseconds: 500));
    expect(tester.takeException(), isNull);
    expect(find.byType(ApsShimmer), findsOneWidget);
  });
}
