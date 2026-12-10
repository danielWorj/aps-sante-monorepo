// src/services/pinWhatsapp.service.js
//
// Envoi sur WhatsApp du code PIN PROVISOIRE d'un compte patient créé sans
// PIN choisi (POST /auth/register-express avec pin_par_whatsapp : prise de
// RDV depuis la page Médecins mobile). Modèle « compte_pin », éditable au
// back-office ; le PIN est masqué dans le journal des messages.

import prisma from "../lib/prisma.js";
import { NOM_MARQUE } from "../lib/marque.js";
import { normaliserNumeroInternational } from "../lib/telephone.js";
import { envoyerMessageModele } from "./modeleMessageWhatsapp.service.js";

/**
 * Jamais d'exception : un échec d'envoi n'annule pas la création du compte
 * (le patient peut demander « Code PIN oublié »).
 * @returns {Promise<{ statut: string }>}
 */
export async function envoyerPinCompteWhatsapp(utilisateur, pin, pays_iso2 = null) {
  const numero = normaliserNumeroInternational(utilisateur.telephone, pays_iso2);
  if (!numero) return { statut: "ignore" };
  try {
    const r = await envoyerMessageModele({
      code: "compte_pin",
      variables: { patient: utilisateur.prenom || "", pin, marque: NOM_MARQUE },
      destinataire: `+${numero}`,
      cle: `compte_pin:${utilisateur.utilisateur_id}`,
      utilisateur_id: utilisateur.utilisateur_id,
    });
    if (r?.message_whatsapp_id) {
      // Le texte envoyé contient le PIN : on ne garde qu'un contenu masqué.
      await prisma.messageWhatsapp
        .update({
          where: { message_whatsapp_id: r.message_whatsapp_id },
          data: { contenu: { modele: "compte_pin", masque: true }, relancable: false },
        })
        .catch(() => {});
    }
    return r ?? { statut: "ignore" };
  } catch (err) {
    console.error(`[compte-pin] WhatsApp compte_pin impossible (${utilisateur.utilisateur_id}) :`, err.message);
    return { statut: "echec" };
  }
}
