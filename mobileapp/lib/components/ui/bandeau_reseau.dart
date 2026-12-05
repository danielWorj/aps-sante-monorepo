// lib/components/ui/bandeau_reseau.dart
//
// Bandeau d'état du réseau, au-dessus de tous les écrans (main.dart) :
//  - hors ligne : « Hors ligne · informations du 4 déc. à 10:32 » ;
//  - retour du réseau : « Connexion rétablie » quelques secondes.
// L'état vient du client HTTP de l'application (utils/cache_hors_ligne.dart).

import 'package:flutter/material.dart';

import '../../utils/cache_hors_ligne.dart';
import '../style/colors.dart';

const _mois = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

String _formaterDate(DateTime d) {
  final h = d.hour.toString().padLeft(2, '0');
  final m = d.minute.toString().padLeft(2, '0');
  return '${d.day} ${_mois[d.month - 1]} à $h:$m';
}

class BandeauReseau extends StatelessWidget {
  final Widget child;
  const BandeauReseau({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        child,
        ListenableBuilder(
          listenable: EtatReseau.instance,
          builder: (context, _) {
            final etat = EtatReseau.instance;
            final visible = etat.horsLigne || etat.retour;
            final bas = MediaQuery.paddingOf(context).bottom + 84;
            return Positioned(
              left: 16,
              right: 16,
              bottom: bas,
              child: IgnorePointer(
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 250),
                  child: !visible
                      ? const SizedBox.shrink()
                      : Center(
                          key: ValueKey(etat.horsLigne),
                          child: Material(
                            color: etat.horsLigne ? const Color(0xFF1F2A26) : AppColors.primary,
                            borderRadius: BorderRadius.circular(8),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    etat.horsLigne ? Icons.wifi_off_rounded : Icons.check_circle_rounded,
                                    size: 18,
                                    color: etat.horsLigne ? const Color(0xFFF5B94A) : Colors.white,
                                  ),
                                  const SizedBox(width: 8),
                                  Flexible(
                                    child: Text.rich(
                                      TextSpan(children: [
                                        TextSpan(
                                          text: etat.horsLigne ? 'Hors ligne' : 'Connexion rétablie',
                                          style: const TextStyle(fontWeight: FontWeight.w700),
                                        ),
                                        if (etat.horsLigne)
                                          TextSpan(
                                            text: etat.depuis != null
                                                ? ' · informations du ${_formaterDate(etat.depuis!)}'
                                                : ' · les informations déjà consultées restent disponibles',
                                          ),
                                      ]),
                                      style: const TextStyle(color: Colors.white, fontSize: 13, height: 1.3),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                ),
              ),
            );
          },
        ),
      ],
    );
  }
}
