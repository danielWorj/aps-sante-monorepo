// src/components/portails/components/demandes-a-confirmer.jsx
//
// Espace médecin — demandes de la page /medecin à confirmer AVANT paiement
// (décisions du 13/12/2026) : le médecin a 4 h pour répondre.
//   - RDV au cabinet : il saisit le lieu en confirmant (vaut acceptation ;
//     après le paiement il pourra seulement changer le lieu) ;
//   - téléconsultation : confirmation simple ;
//   - refus : motif facultatif ; le patient est prévenu et d'autres médecins
//     lui sont proposés.
// Le patient reçoit ensuite le lien de paiement sur WhatsApp.
import { useEffect, useState } from "react";

import { confirmerDemandeRdv, refuserDemandeRdv } from "../../../services/medecinService";
import { useToast } from "../../feedback";
import "./demandes-a-confirmer.css";

const CLE_DERNIER_LIEU = "aps_medecin_dernier_lieu";
const lireDernierLieu = () => { try { return localStorage.getItem(CLE_DERNIER_LIEU) || ""; } catch { return ""; } };
const garderLieu = (l) => { try { localStorage.setItem(CLE_DERNIER_LIEU, l); } catch { /* ignoré */ } };

const nomPatient = (rdv) => [rdv.patient?.utilisateur?.prenom, rdv.patient?.utilisateur?.nom].filter(Boolean).join(" ") || "Patient";
const dateLisible = (iso) => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

function tempsRestant(iso, maintenant) {
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - maintenant) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, "0")}` : `${m} min`;
}

function Demande({ rdv, maintenant, onTraitee }) {
  const toast = useToast();
  const physique = rdv.type_rdv === "physique";
  const [mode, setMode] = useState(null); // null | 'confirmer' | 'refuser'
  const [lieu, setLieu] = useState(lireDernierLieu);
  const [commentaire, setCommentaire] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState(null);

  const agir = async (action) => {
    setErreur(null);
    if (action === "confirmer" && physique && !lieu.trim()) return setErreur("Indiquez le lieu de la consultation.");
    setEnvoi(true);
    try {
      if (action === "confirmer") {
        await confirmerDemandeRdv(rdv.rdv_id, physique ? lieu.trim() : null);
        if (physique) garderLieu(lieu.trim());
        toast.succes("Rendez-vous confirmé : le patient a reçu le lien de paiement.");
      } else {
        await refuserDemandeRdv(rdv.rdv_id, commentaire.trim() || null);
        toast.info("Demande refusée : le patient a été prévenu.");
      }
      onTraitee();
    } catch (err) {
      setErreur(err?.message || "Action impossible. Réessayez.");
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <article className="dac-carte">
      <div className="dac-tete">
        <div>
          <h3>{nomPatient(rdv)}</h3>
          <div className="dac-meta">
            <span><i className="fa-solid fa-calendar" /> {dateLisible(rdv.date_creneau)}</span>
            <span><i className={`fa-solid ${physique ? "fa-house-medical" : "fa-video"}`} /> {physique ? "Au cabinet" : "Téléconsultation"}</span>
          </div>
        </div>
        <span className="dac-delai" title="Temps restant pour répondre">
          <i className="fa-solid fa-hourglass-half" /> {tempsRestant(rdv.echeance_phase, maintenant)}
        </span>
      </div>
      {rdv.motif && <p className="dac-motif">{rdv.motif}</p>}

      {mode === "confirmer" && physique && (
        <div className="dac-champ">
          <label htmlFor={`dac-lieu-${rdv.rdv_id}`}>Lieu de la consultation</label>
          <input id={`dac-lieu-${rdv.rdv_id}`} className="form-control" value={lieu} maxLength={500}
            placeholder="Ex. : Cabinet Bastos, rue 1.234, 2e étage" onChange={(e) => setLieu(e.target.value)} />
          <small>Le patient le verra avec le lien de paiement.</small>
        </div>
      )}
      {mode === "refuser" && (
        <div className="dac-champ">
          <label htmlFor={`dac-com-${rdv.rdv_id}`}>Message au patient (facultatif)</label>
          <input id={`dac-com-${rdv.rdv_id}`} className="form-control" value={commentaire} maxLength={500}
            placeholder="Ex. : absent ce jour-là" onChange={(e) => setCommentaire(e.target.value)} />
        </div>
      )}
      {erreur && <div className="alert alert-danger py-2 mb-2">{erreur}</div>}

      <div className="dac-actions">
        {mode === null && (
          <>
            <button type="button" className="btn btn-outline-danger btn-sm-aps" onClick={() => setMode("refuser")}>Refuser</button>
            <button type="button" className="btn btn-primary btn-sm-aps"
              onClick={() => (physique ? setMode("confirmer") : agir("confirmer"))} disabled={envoi}>
              <i className="fa-solid fa-check" /> Confirmer
            </button>
          </>
        )}
        {mode !== null && (
          <>
            <button type="button" className="btn btn-outline-secondary btn-sm-aps" onClick={() => { setMode(null); setErreur(null); }} disabled={envoi}>Retour</button>
            <button type="button" className={`btn btn-sm-aps ${mode === "refuser" ? "btn-danger" : "btn-primary"}`} onClick={() => agir(mode)} disabled={envoi}>
              {envoi ? "Envoi…" : mode === "refuser" ? "Refuser la demande" : "Confirmer avec ce lieu"}
            </button>
          </>
        )}
      </div>
    </article>
  );
}

export default function DemandesAConfirmer({ rendezVous, onMaj }) {
  const [maintenant, setMaintenant] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setMaintenant(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const demandes = rendezVous
    .filter((r) => r.a_confirmer && new Date(r.echeance_phase).getTime() > maintenant)
    .sort((a, b) => new Date(a.echeance_phase) - new Date(b.echeance_phase));
  if (!demandes.length) return null;

  return (
    <section className="dac" aria-labelledby="dac-titre">
      <h2 id="dac-titre"><i className="fa-solid fa-bell" /> Demandes à confirmer <span className="tab-count">{demandes.length}</span></h2>
      <p className="dac-aide">Vous avez 4 h pour répondre. Le patient paie après votre confirmation.</p>
      {demandes.map((r) => <Demande key={r.rdv_id} rdv={r} maintenant={maintenant} onTraitee={onMaj} />)}
    </section>
  );
}
