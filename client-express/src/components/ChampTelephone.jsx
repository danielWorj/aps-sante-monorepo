// src/components/ChampTelephone.jsx — pays + numéro local (le serveur normalise avec le pays).
export default function ChampTelephone({ valeur, onChange, pays, listePays, onPays }) {
  return (
    <label className="champ">
      <span>Numéro de téléphone</span>
      <div className="tel">
        <select value={pays?.pays_id ?? ''} onChange={(e) => onPays(e.target.value)} aria-label="Pays">
          {listePays.map((p) => <option key={p.pays_id} value={p.pays_id}>{p.code_iso2} · {p.nom}</option>)}
        </select>
        <input
          type="tel" inputMode="tel" autoComplete="tel" placeholder="6 99 00 00 00"
          value={valeur} onChange={(e) => onChange(e.target.value)} required
        />
      </div>
    </label>
  );
}
