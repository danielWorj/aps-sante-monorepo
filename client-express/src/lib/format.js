// src/lib/format.js — formats d'affichage.

/** Nom affiché d'un médecin : « Dr Prénom Nom ». */
export function nomMedecin(m) {
  return `Dr ${m?.utilisateur?.prenom ?? ''} ${m?.utilisateur?.nom ?? ''}`.trim();
}

/** Montant lisible : « 15 000 FCFA » (XAF) ou format monétaire de la devise. */
export function montant(n, devise = 'XAF') {
  const code = String(devise || 'XAF').toUpperCase();
  if (code === 'XAF' || code === 'XOF') return `${new Intl.NumberFormat('fr-FR').format(Math.round(Number(n) || 0))} FCFA`;
  try {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: code }).format(Number(n) || 0);
  } catch {
    return `${n} ${code}`;
  }
}

/** « aujourd'hui », « demain » ou « jeu. 12 déc. » pour un jour AAAA-MM-JJ. */
export function jourRelatif(jourIso, maintenant = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const demain = new Date(maintenant);
  demain.setDate(demain.getDate() + 1);
  if (jourIso === iso(maintenant)) return 'aujourd’hui';
  if (jourIso === iso(demain)) return 'demain';
  const d = new Date(`${jourIso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? jourIso
    : d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
