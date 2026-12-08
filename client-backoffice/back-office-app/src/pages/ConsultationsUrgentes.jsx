// src/pages/ConsultationsUrgentes.jsx
//
// Consultations urgentes (maquette mobile/backoffice-consultation-urgente.html) :
// le patient a signalé une urgence (spécialité, ville, moment, médecin choisi
// parmi les 4 mieux notés libres). Ici, un admin du pays :
//   1. la prend en charge (les autres admins la voient « En cours » à son nom) ;
//   2. appelle le médecin hors application ;
//   3. « Urgence acceptée » -> RDV créé, lien de paiement (24 h) par WhatsApp ;
//      « Médecin indisponible » -> propose un autre médecin (application +
//      WhatsApp) ; « Refuser » -> le patient est prévenu.
// La sonnerie et les compteurs viennent de AlertesUrgencesContext. Le serveur
// reste la source de vérité (statut suivi par le RDV : payé, expiré…).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../components/feedback';
import { useAlertesUrgences } from '../context/AlertesUrgencesContext';
import * as service from '../services/consultationUrgenteService';
import './../assets/style/consultationsUrgentes.css';

const STATUTS_URGENCE = {
  nouvelle: { libelle: 'Nouvelle', badge: 'is-danger', icone: 'fa-bell' },
  en_cours: { libelle: 'En cours', badge: 'is-info', icone: 'fa-phone' },
  lien_envoye: { libelle: 'Lien envoyé', badge: 'is-warning', icone: 'fa-link' },
  proposee: { libelle: 'Autre médecin proposé', badge: 'is-warning', icone: 'fa-right-left' },
  payee: { libelle: 'Payée · RDV confirmé', badge: 'is-success', icone: 'fa-circle-check' },
  refusee: { libelle: 'Refusée', badge: 'is-neutral', icone: 'fa-xmark' },
  annulee: { libelle: 'Annulée', badge: 'is-neutral', icone: 'fa-ban' },
  expiree: { libelle: 'Lien expiré', badge: 'is-neutral', icone: 'fa-hourglass-end' },
};
const FILTRES = [
  ['', 'Tous les statuts'],
  ['a_traiter', 'À traiter'],
  ['attente_paiement', 'En attente de paiement'],
  ['payee', 'Payées'],
  ['closes', 'Closes (refusées, annulées, expirées)'],
];
const MOMENTS = {
  asap: "Aujourd'hui, dès que possible",
  matin: "Aujourd'hui matin",
  aprem: "Aujourd'hui après-midi",
  soir: "Aujourd'hui soir",
  demain: 'Demain',
};
const ACTIONS_JOURNAL = {
  creee: 'Demande reçue',
  prise_en_charge: 'Prise en charge',
  acceptee: 'Urgence acceptée · lien de paiement envoyé',
  medecin_propose: 'Autre médecin proposé · application + WhatsApp',
  proposition_refusee: 'Proposition refusée par le patient',
  lien_renvoye: 'Lien de paiement renvoyé',
  refusee: 'Refusée · patient prévenu',
  payee: 'Paiement reçu · RDV confirmé',
  expiree: 'Lien expiré · créneau libéré',
  annulee: 'RDV annulé avant paiement',
};
const MOTIFS_REFUS = [
  'Aucun médecin disponible à ce moment',
  "Demande hors du champ d'une consultation",
  'Patient injoignable',
];
const LIMITE = 30;
const STATUTS_A_TRAITER = ['nouvelle', 'en_cours'];
const STATUTS_LIEN = ['lien_envoye', 'proposee'];

const montant = (m) =>
  m?.tarif_indicatif == null ? '—' : `${new Intl.NumberFormat('fr-FR').format(m.tarif_indicatif)} ${m.devise || 'FCFA'}`;
const note = (m) =>
  m?.nombre_avis ? `★ ${Number(m.note_moyenne).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} (${m.nombre_avis})` : 'Sans avis';
const nomPatient = (p) => `${p?.prenom ?? ''} ${p?.nom ?? ''}`.trim() || '—';

function dateIci(iso, fuseau, options = {}) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      timeZone: fuseau || undefined,
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', ...options,
    });
  } catch {
    return new Date(iso).toLocaleString('fr-FR');
  }
}
const heureIci = (iso, fuseau) => dateIci(iso, fuseau, { day: undefined, month: undefined });

/** Jour (AAAA-MM-JJ) et heure (HH:mm) muraux d'un instant dans le fuseau du pays. */
function jourHeure(iso, fuseau) {
  if (!iso) return { jour: '', heure: '' };
  const d = new Date(iso);
  try {
    const jour = new Intl.DateTimeFormat('en-CA', { timeZone: fuseau, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    const heure = new Intl.DateTimeFormat('en-GB', { timeZone: fuseau, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    return { jour, heure };
  } catch {
    return { jour: d.toISOString().slice(0, 10), heure: d.toISOString().slice(11, 16) };
  }
}

function libelleMoment(u) {
  if (u.moment === 'precis') return dateIci(u.date_souhaitee, u.fuseau, { weekday: 'short' });
  return MOMENTS[u.moment] || u.moment;
}

function Badge({ statut }) {
  const s = STATUTS_URGENCE[statut] || { libelle: statut, badge: 'is-neutral', icone: 'fa-circle' };
  return <span className={`aps-badge ${s.badge}`}><i className={`fa-solid ${s.icone} me-1`}></i>{s.libelle}</span>;
}

function Avatar({ m }) {
  return <span className="urg-av">{m?.photo_url ? <img src={m.photo_url} alt="" /> : <i className="fa-solid fa-user-doctor"></i>}</span>;
}

const lienWhatsapp = (tel) => `https://wa.me/${String(tel || '').replace(/\D/g, '')}`;

export default function ConsultationsUrgentes() {
  const toast = useToast();
  const { compteurs, sonActif, basculerSon, rafraichir: rafraichirCompteurs } = useAlertesUrgences();
  const [params, setParams] = useSearchParams();
  const [filtre, setFiltre] = useState('');
  const [page, setPage] = useState(1);
  const [donnees, setDonnees] = useState({ urgences: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState(null);

  // Panneau de traitement
  const ouverteId = params.get('ouvrir');
  const [detail, setDetail] = useState(null);
  const [etape, setEtape] = useState(null); // null | 'autre' | 'refus'
  const [choix, setChoix] = useState(null); // medecin_id
  const [rdv, setRdv] = useState({ jour: '', heure: '' });
  const [autres, setAutres] = useState(null); // médecins hors liste affichée
  const [motif, setMotif] = useState(MOTIFS_REFUS[0]);
  const [lien, setLien] = useState(null);
  const [enCours, setEnCours] = useState(false);

  const charger = useCallback(async () => {
    try {
      const d = await service.listerUrgences({ statut: filtre, page, limite: LIMITE });
      setDonnees(d);
      setErreur(null);
    } catch (err) {
      setErreur(err.message || 'Impossible de charger les consultations urgentes.');
    } finally {
      setLoading(false);
    }
  }, [filtre, page]);

  useEffect(() => {
    let actif = true;
    (async () => {
      try {
        const d = await service.listerUrgences({ statut: filtre, page, limite: LIMITE });
        if (actif) { setDonnees(d); setErreur(null); }
      } catch (err) {
        if (actif) setErreur(err.message || 'Impossible de charger les consultations urgentes.');
      } finally {
        if (actif) setLoading(false);
      }
    })();
    return () => { actif = false; };
  }, [filtre, page]);

  // Une nouvelle urgence est arrivée (sondage) : la liste suit.
  const plusRecente = compteurs?.plus_recente?.urgence_id;
  useEffect(() => {
    if (!plusRecente) return undefined;
    let actif = true;
    (async () => {
      try {
        const d = await service.listerUrgences({ statut: filtre, page, limite: LIMITE });
        if (actif) setDonnees(d);
      } catch {
        // Silencieux : la liste reste celle déjà affichée.
      }
    })();
    return () => { actif = false; };
  }, [plusRecente, filtre, page]);

  // Panneau : chargement du détail de l'urgence ouverte.
  useEffect(() => {
    if (!ouverteId) return undefined;
    let actif = true;
    (async () => {
      try {
        const d = await service.detailUrgence(ouverteId);
        if (!actif) return;
        setDetail(d);
        const ref = d.medecins_affiches?.find((m) => m.choisi) ?? null;
        setChoix(null);
        setRdv(jourHeure(ref?.creneau?.debut ?? d.date_souhaitee, d.fuseau));
      } catch (err) {
        if (actif) toast.erreur(err.message || 'Urgence introuvable.');
      }
    })();
    return () => { actif = false; };
  }, [ouverteId, toast]);

  const ouvrir = (id) => {
    setEtape(null);
    setAutres(null);
    setLien(null);
    setDetail(null);
    setParams((p) => { const n = new URLSearchParams(p); n.set('ouvrir', id); return n; });
  };
  const fermer = () => {
    setDetail(null);
    setEtape(null);
    setParams((p) => { const n = new URLSearchParams(p); n.delete('ouvrir'); return n; });
  };

  const apresAction = async (d, message) => {
    if (d) setDetail(d);
    if (message) toast.succes(message);
    await Promise.all([charger(), rafraichirCompteurs()]);
  };

  const executer = async (fn) => {
    setEnCours(true);
    try {
      await fn();
    } catch (err) {
      toast.erreur(err.message || 'Action impossible.');
      if (err?.data?.code === 'MODIFIEE' || err?.data?.code === 'DEJA_TRAITEE') await apresAction(null, null);
    } finally {
      setEnCours(false);
    }
  };

  const prendre = (id, forcer = false) =>
    executer(async () => {
      const d = await service.prendreEnCharge(id, { forcer });
      if (ouverteId !== id) ouvrir(id);
      await apresAction(d, 'Urgence prise en charge : appelez le médecin.');
    });

  const accepter = () =>
    executer(async () => {
      const r = await service.attribuerMedecin(detail.urgence_id, { jour: rdv.jour, heure: rdv.heure });
      setLien(r.lien);
      await apresAction(await service.detailUrgence(detail.urgence_id), 'Urgence acceptée : WhatsApp envoyé au patient avec le lien de paiement (24 h).');
    });

  const proposer = () =>
    executer(async () => {
      const r = await service.attribuerMedecin(detail.urgence_id, { medecin_id: choix, jour: rdv.jour, heure: rdv.heure });
      setLien(r.lien);
      setEtape(null);
      await apresAction(await service.detailUrgence(detail.urgence_id), 'Médecin proposé : le patient est prévenu dans l\'application et sur WhatsApp.');
    });

  const refuser = () =>
    executer(async () => {
      const d = await service.refuserUrgence(detail.urgence_id, motif);
      setEtape(null);
      await apresAction(d, 'Urgence refusée : le patient est prévenu.');
    });

  const renvoyer = () =>
    executer(async () => {
      const r = await service.renvoyerLien(detail.urgence_id);
      setLien(r.lien);
      await apresAction(r.urgence, 'Nouveau lien de paiement envoyé sur WhatsApp (l\'ancien ne fonctionne plus).');
    });

  const chargerAutres = () =>
    executer(async () => {
      const r = await service.autresMedecins(detail.urgence_id);
      const affiches = new Set((detail.medecins_affiches || []).map((m) => m.medecin_id));
      setAutres((r.medecins || []).filter((m) => !affiches.has(m.medecin_id)));
    });

  const choisirMedecin = (m) => {
    setChoix(m.medecin_id);
    if (m.creneau?.debut) setRdv(jourHeure(m.creneau.debut, detail.fuseau));
  };

  const copierLien = async () => {
    try {
      await navigator.clipboard.writeText(lien);
      toast.succes('Lien copié.');
    } catch {
      toast.erreur('Copie impossible : sélectionnez le lien à la main.');
    }
  };

  const { urgences, total } = donnees;
  const pages = Math.max(1, Math.ceil(total / LIMITE));
  const kpis = [
    ['À traiter', 'fa-bell', compteurs?.a_traiter],
    ['En attente de paiement', 'fa-hourglass-half', compteurs?.attente_paiement],
    ['Payées (24 h)', 'fa-circle-check', compteurs?.payees_24h],
    ['Refusées ou expirées (24 h)', 'fa-xmark', compteurs?.closes_24h],
  ];

  return (
    <main className="aps-content">
      <div className="aps-page-header">
        <div>
          <div className="aps-breadcrumb">
            Back-office <span className="sep">/</span> Activité <span className="sep">/</span> Consultations urgentes
          </div>
          <h1>Consultations urgentes</h1>
        </div>
        <div className="d-flex gap-2">
          <button className="btn btn-light" onClick={basculerSon} title="Sonnerie tant qu'une urgence n'est pas prise en charge">
            <i className={`fa-solid ${sonActif ? 'fa-volume-high' : 'fa-volume-xmark'} me-2`}></i>
            {sonActif ? 'Son activé' : 'Son coupé'}
          </button>
          <button className="btn btn-light" onClick={() => { setLoading(true); charger(); rafraichirCompteurs(); }} disabled={loading}>
            <i className="fa-solid fa-rotate me-2"></i>Actualiser
          </button>
        </div>
      </div>

      <div className="row g-3 mb-4">
        {kpis.map(([l, i, v]) => (
          <div className="col-6 col-md-3" key={l}>
            <div className="aps-kpi">
              <div className="aps-kpi__label"><i className={`fa-solid ${i} me-1`}></i>{l}</div>
              <div className="aps-kpi__value">{v ?? '…'}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="aps-card">
        <div className="aps-toolbar p-3 d-flex gap-2 flex-wrap">
          <select className="form-select" style={{ maxWidth: 280 }} value={filtre}
            onChange={(e) => { setLoading(true); setFiltre(e.target.value); setPage(1); }}>
            {FILTRES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>

        {erreur && <div className="alert alert-danger m-3">{erreur}</div>}

        <div className="aps-table-wrap">
          <table className="table aps-table">
            <thead>
              <tr>
                <th>Reçue le</th>
                <th>Patient</th>
                <th>Demande</th>
                <th>Médecin</th>
                <th>Statut</th>
                <th className="text-end">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6}><div className="aps-empty-mini">Chargement…</div></td></tr>
              ) : urgences.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="aps-empty-mini">
                      <i className="fa-solid fa-bell-concierge d-block mb-2" style={{ fontSize: 22 }}></i>
                      Aucune consultation urgente pour ces filtres.
                    </div>
                  </td>
                </tr>
              ) : (
                urgences.map((u) => {
                  const aTraiter = STATUTS_A_TRAITER.includes(u.statut);
                  const medecin = u.medecin || u.medecin_choisi;
                  return (
                    <tr key={u.urgence_id} className={u.statut === 'nouvelle' ? 'is-nouvelle' : ''}>
                      <td>
                        {u.statut === 'nouvelle' && <span className="urg-point"></span>}
                        {dateIci(u.date_creation, u.fuseau)}
                        <div className="aps-text-muted small">{u.numero}</div>
                      </td>
                      <td>
                        <span className="cell-title">{nomPatient(u.patient)}</span>
                        <div className="aps-text-muted small urg-tel">{u.patient?.telephone || '—'}</div>
                      </td>
                      <td>
                        <span className="cell-title">{u.specialite?.nom}</span>
                        <div className="aps-text-muted small">{u.ville?.nom} · {libelleMoment(u)}</div>
                      </td>
                      <td>
                        {medecin ? (
                          <>
                            <span className="cell-title">{medecin.nom_complet}</span>
                            <div className="aps-text-muted small">{montant(medecin)}</div>
                          </>
                        ) : (
                          <span className="aps-text-muted">À trouver</span>
                        )}
                        {u.proposee && u.medecin && (
                          <div className="small mt-1"><i className="fa-solid fa-right-left me-1"></i>Proposé au lieu de {u.medecin_choisi?.nom_complet || 'aucun'}</div>
                        )}
                      </td>
                      <td>
                        <Badge statut={u.statut} />
                        {u.pris_en_charge_par && <div className="small aps-text-muted mt-1">{u.pris_en_charge_par}</div>}
                        {STATUTS_LIEN.includes(u.statut) && u.rdv?.echeance_paiement && (
                          <div className="small aps-text-muted">Expire {dateIci(u.rdv.echeance_paiement, u.fuseau)}</div>
                        )}
                      </td>
                      <td className="text-end">
                        <div className="aps-row-actions">
                          <button className={`btn btn-sm ${aTraiter ? 'btn-primary' : 'btn-light'}`} onClick={() => ouvrir(u.urgence_id)}>
                            {aTraiter
                              ? <><i className="fa-solid fa-phone me-1"></i>Traiter</>
                              : <><i className="fa-solid fa-eye me-1"></i>Voir</>}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {pages > 1 && (
          <div className="d-flex justify-content-between align-items-center p-3">
            <span className="aps-text-muted small">{total} urgence(s) · page {page} / {pages}</span>
            <div className="d-flex gap-2">
              <button className="btn btn-sm btn-light" disabled={page <= 1 || loading} onClick={() => { setLoading(true); setPage((p) => p - 1); }}>Précédente</button>
              <button className="btn btn-sm btn-light" disabled={page >= pages || loading} onClick={() => { setLoading(true); setPage((p) => p + 1); }}>Suivante</button>
            </div>
          </div>
        )}
      </div>

      {ouverteId && (
        <>
          <div className="urg-voile" onClick={fermer}></div>
          <PanneauUrgence
            u={detail}
            etape={etape}
            setEtape={setEtape}
            choix={choix}
            choisirMedecin={choisirMedecin}
            rdv={rdv}
            setRdv={setRdv}
            autres={autres}
            chargerAutres={chargerAutres}
            motif={motif}
            setMotif={setMotif}
            lien={lien}
            copierLien={copierLien}
            enCours={enCours}
            fermer={fermer}
            prendre={prendre}
            accepter={accepter}
            proposer={proposer}
            refuser={refuser}
            renvoyer={renvoyer}
          />
        </>
      )}
    </main>
  );
}

function PanneauUrgence({
  u, etape, setEtape, choix, choisirMedecin, rdv, setRdv, autres, chargerAutres, motif, setMotif,
  lien, copierLien, enCours, fermer, prendre, accepter, proposer, refuser, renvoyer,
}) {
  const affiches = useMemo(() => u?.medecins_affiches ?? [], [u]);
  if (!u) {
    return (
      <aside className="urg-panneau" role="dialog" aria-modal="true" aria-label="Consultation urgente">
        <div className="urg-panneau__corps"><div className="aps-empty-mini">Chargement…</div></div>
      </aside>
    );
  }
  const actif = u.statut === 'en_cours';
  const aAppeler = u.medecin || affiches.find((m) => m.choisi) || u.medecin_choisi;
  const autresAffiches = affiches.filter((m) => !m.choisi);
  const choixHorsListe = autres?.find((m) => m.medecin_id === choix);
  const choixAffiche = affiches.find((m) => m.medecin_id === choix);
  const choixMedecin = choixAffiche || choixHorsListe;
  const heureOk = /^\d{4}-\d{2}-\d{2}$/.test(rdv.jour) && /^\d{2}:\d{2}$/.test(rdv.heure);

  const champHeure = (
    <div className="mt-2">
      <label className="form-label small fw-semibold mb-1">Heure du rendez-vous convenue avec le médecin ({u.pays?.nom})</label>
      <div className="urg-heure">
        <input type="date" className="form-control form-control-sm" value={rdv.jour} onChange={(e) => setRdv((r) => ({ ...r, jour: e.target.value }))} />
        <input type="time" className="form-control form-control-sm" value={rdv.heure} onChange={(e) => setRdv((r) => ({ ...r, heure: e.target.value }))} />
      </div>
    </div>
  );

  const ligneMedecin = (m) => (
    <label key={m.medecin_id} className={`urg-choix ${choix === m.medecin_id ? 'is-selected' : ''}`}>
      <input type="radio" name="autre-medecin" checked={choix === m.medecin_id} onChange={() => choisirMedecin(m)} />
      <Avatar m={m} />
      <span style={{ flex: 1 }}>
        <b>{m.nom_complet}</b>
        <div className="aps-text-muted small">
          {note(m)} · {montant(m)} · {m.creneau?.debut ? `libre à ${heureIci(m.creneau.debut, u.fuseau)}` : 'pas de créneau libre ce jour'}
          {m.encore_libre === false && m.creneau?.debut ? ' (créneau pris depuis)' : ''}
          {m.ville?.nom ? ` · ${m.ville.nom}` : ''}
        </div>
        <div className="urg-tel small">{m.telephone || '—'}</div>
      </span>
      {m.telephone && (
        <a href={`tel:${m.telephone}`} className="btn btn-sm btn-light" title="Appeler" onClick={(e) => e.stopPropagation()}>
          <i className="fa-solid fa-phone"></i>
        </a>
      )}
    </label>
  );

  let pied;
  if (actif && etape === 'autre') {
    pied = (
      <>
        <button className="btn btn-light me-auto" onClick={() => setEtape(null)}>Retour</button>
        <button className="btn btn-primary" disabled={!choix || !heureOk || enCours} onClick={proposer}>
          <i className="fa-solid fa-paper-plane me-2"></i>Proposer ce médecin
        </button>
      </>
    );
  } else if (actif && etape === 'refus') {
    pied = (
      <>
        <button className="btn btn-light me-auto" onClick={() => setEtape(null)}>Retour</button>
        <button className="btn btn-danger" disabled={enCours} onClick={refuser}>
          <i className="fa-solid fa-xmark me-2"></i>Refuser et prévenir le patient
        </button>
      </>
    );
  } else if (actif) {
    pied = (
      <>
        <button className="btn btn-outline-danger me-auto" onClick={() => setEtape('refus')}>
          <i className="fa-solid fa-xmark me-1"></i>Refuser
        </button>
        {u.medecin_choisi ? (
          <>
            <button className="btn btn-light" onClick={() => setEtape('autre')}>
              <i className="fa-solid fa-right-left me-2"></i>Médecin indisponible
            </button>
            <button className="btn btn-success" disabled={!heureOk || enCours} onClick={accepter}>
              <i className="fa-solid fa-check me-2"></i>Urgence acceptée
            </button>
          </>
        ) : (
          <button className="btn btn-primary" onClick={() => setEtape('autre')}>
            <i className="fa-solid fa-user-doctor me-2"></i>Choisir un médecin
          </button>
        )}
      </>
    );
  } else if (u.statut === 'nouvelle') {
    pied = (
      <button className="btn btn-danger" disabled={enCours} onClick={() => prendre(u.urgence_id)}>
        <i className="fa-solid fa-hand me-2"></i>Je la prends en charge
      </button>
    );
  } else if (STATUTS_LIEN.includes(u.statut)) {
    pied = (
      <>
        <button className="btn btn-light me-auto" disabled={enCours} onClick={renvoyer}>
          <i className="fa-brands fa-whatsapp me-2"></i>Renvoyer le lien
        </button>
        <button className="btn btn-light" onClick={fermer}>Fermer</button>
      </>
    );
  } else {
    pied = <button className="btn btn-light" onClick={fermer}>Fermer</button>;
  }

  return (
    <aside className="urg-panneau" role="dialog" aria-modal="true" aria-labelledby="urgPanneauTitre">
      <div className="urg-panneau__tete">
        <div style={{ flex: 1 }}>
          <h2 id="urgPanneauTitre">{nomPatient(u.patient)}</h2>
          <div className="d-flex gap-2 align-items-center flex-wrap">
            <Badge statut={u.statut} />
            <span className="aps-text-muted small">
              {u.numero} · reçue le {dateIci(u.date_creation, u.fuseau)}{u.pris_en_charge_par ? ` · ${u.pris_en_charge_par}` : ''}
            </span>
          </div>
        </div>
        <button className="btn btn-sm btn-light" onClick={fermer} aria-label="Fermer"><i className="fa-solid fa-xmark"></i></button>
      </div>

      <div className="urg-panneau__corps">
        {u.statut === 'nouvelle' && (
          <div className="aps-notice is-danger mb-3">
            <i className="fa-solid fa-bell"></i>
            <span>Personne ne traite encore cette urgence. En la prenant en charge, vous la réservez : les autres administrateurs la voient « En cours » avec votre nom.</span>
          </div>
        )}
        {u.statut === 'en_cours' && u.pris_en_charge_par_id && (
          <div className="aps-notice is-info mb-3">
            <i className="fa-solid fa-phone"></i>
            <span>Prise en charge par {u.pris_en_charge_par}. Pour la reprendre, <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => prendre(u.urgence_id, true)}>forcez la prise en charge</button>.</span>
          </div>
        )}
        {STATUTS_LIEN.includes(u.statut) && u.rdv?.echeance_paiement && (
          <div className="aps-notice is-warning mb-3">
            <i className="fa-solid fa-hourglass-half"></i>
            <span>En attente du paiement du patient. Lien valable jusqu'au <b className="urg-compte">{dateIci(u.rdv.echeance_paiement, u.fuseau)}</b> ; passé ce délai, le rendez-vous est annulé et le créneau libéré.</span>
          </div>
        )}

        <div className="urg-bloc">
          <div className="urg-bloc__titre">Patient</div>
          <div className="urg-bloc__corps">
            <div className="urg-ligne"><span>Nom</span><span>{nomPatient(u.patient)}</span></div>
            <div className="urg-ligne"><span>Téléphone (WhatsApp)</span><span className="urg-tel">{u.patient?.telephone || '—'}</span></div>
            {u.patient?.telephone && (
              <div className="d-flex gap-2 mt-2">
                <a href={`tel:${u.patient.telephone}`} className="btn btn-sm btn-light"><i className="fa-solid fa-phone me-1"></i>Appeler</a>
                <a href={lienWhatsapp(u.patient.telephone)} target="_blank" rel="noreferrer" className="btn btn-sm btn-light">
                  <i className="fa-brands fa-whatsapp me-1"></i>WhatsApp
                </a>
              </div>
            )}
          </div>
        </div>

        <div className="urg-bloc">
          <div className="urg-bloc__titre">Demande</div>
          <div className="urg-bloc__corps">
            <div className="urg-ligne"><span>Spécialité</span><span>{u.specialite?.nom}</span></div>
            <div className="urg-ligne"><span>Ville</span><span>{u.ville?.nom}{u.pays?.nom ? `, ${u.pays.nom}` : ''}</span></div>
            <div className="urg-ligne"><span>Moment souhaité</span><span>{libelleMoment(u)}</span></div>
            <div className="urg-ligne"><span>Type</span><span>Consultation au cabinet</span></div>
          </div>
        </div>

        <div className="urg-bloc">
          <div className="urg-bloc__titre">
            {u.proposee ? 'Médecin proposé' : u.medecin ? 'Médecin du rendez-vous' : 'Médecin choisi par le patient'}
            {aAppeler && <span className="normal">{montant(aAppeler)} · tarif du profil</span>}
          </div>
          <div className="urg-bloc__corps">
            {aAppeler ? (
              <>
                <div className="urg-med">
                  <Avatar m={aAppeler} />
                  <div style={{ flex: 1 }}>
                    <b>{aAppeler.nom_complet}</b>
                    <div className="aps-text-muted small">
                      {note(aAppeler)}
                      {u.rdv?.date_creneau
                        ? ` · RDV le ${dateIci(u.rdv.date_creneau, u.fuseau)}`
                        : aAppeler.creneau?.debut ? ` · libre à ${heureIci(aAppeler.creneau.debut, u.fuseau)}` : ''}
                      {aAppeler.encore_libre === false && !u.rdv ? ' (créneau pris depuis)' : ''}
                    </div>
                    <div className="urg-tel">{aAppeler.telephone || '—'}</div>
                  </div>
                  {aAppeler.telephone && (
                    <a href={`tel:${aAppeler.telephone}`} className={`btn btn-sm ${actif && !etape ? 'btn-primary' : 'btn-light'}`}>
                      <i className="fa-solid fa-phone me-1"></i>Appeler
                    </a>
                  )}
                </div>
                {u.proposee && u.medecin_choisi && (
                  <div className="small aps-text-muted mt-2">Choix initial du patient : {u.medecin_choisi.nom_complet} (indisponible)</div>
                )}
                {actif && !etape && u.medecin_choisi && champHeure}
              </>
            ) : (
              <div className="aps-text-muted">Le patient n'a pas choisi de médecin (aucun n'était libre). Choisissez-en un après l'avoir appelé.</div>
            )}
          </div>
        </div>

        {actif && etape === 'autre' && (
          <div className="urg-bloc">
            <div className="urg-bloc__titre">
              {autresAffiches.length ? `Proposer l'un des ${autresAffiches.length} autres médecins affichés au patient` : 'Choisir un médecin'}
            </div>
            <div className="urg-bloc__corps">
              {autresAffiches.map(ligneMedecin)}
              {autres === null ? (
                <button type="button" className="btn btn-sm btn-light mb-2" disabled={enCours} onClick={chargerAutres}>
                  <i className="fa-solid fa-magnifying-glass me-1"></i>Voir les autres médecins de la spécialité
                </button>
              ) : autres.length === 0 ? (
                <div className="small aps-text-muted mb-2">Aucun autre médecin de cette spécialité dans ce pays.</div>
              ) : (
                <>
                  <div className="small fw-semibold mt-2 mb-2">Autres médecins de la spécialité</div>
                  {autres.map(ligneMedecin)}
                </>
              )}
              {choixMedecin && champHeure}
              <div className="aps-notice is-info mt-2">
                <i className="fa-solid fa-circle-info"></i>
                <span>Appelez d'abord le médecin pour vérifier qu'il est disponible. Le patient reçoit la proposition dans l'application et sur WhatsApp, avec le lien de paiement (24 h).</span>
              </div>
            </div>
          </div>
        )}

        {actif && etape === 'refus' && (
          <div className="urg-bloc">
            <div className="urg-bloc__titre">Refuser l'urgence</div>
            <div className="urg-bloc__corps">
              <label className="form-label small fw-semibold" htmlFor="urgMotif">Motif envoyé au patient (WhatsApp)</label>
              <select id="urgMotif" className="form-select mb-2" value={motif} onChange={(e) => setMotif(e.target.value)}>
                {MOTIFS_REFUS.map((m) => <option key={m}>{m}</option>)}
              </select>
              <div className="aps-notice is-warning">
                <i className="fa-solid fa-triangle-exclamation"></i>
                <span>Le patient est prévenu et invité à choisir un autre moment. Aucun paiement n'a été fait.</span>
              </div>
            </div>
          </div>
        )}

        {lien && (
          <div className="urg-bloc">
            <div className="urg-bloc__titre">Lien de paiement envoyé au patient</div>
            <div className="urg-bloc__corps">
              <div className="urg-lien mb-2">{lien}</div>
              <button type="button" className="btn btn-sm btn-light" onClick={copierLien}><i className="fa-regular fa-copy me-1"></i>Copier</button>
              <div className="small aps-text-muted mt-2">Texte du message modifiable dans Configuration › WhatsApp (modèles « urgence_… »).</div>
            </div>
          </div>
        )}

        {u.motif_refus && (
          <div className="urg-bloc">
            <div className="urg-bloc__titre">Motif du refus</div>
            <div className="urg-bloc__corps">{u.motif_refus}</div>
          </div>
        )}

        <div className="urg-bloc">
          <div className="urg-bloc__titre">Journal</div>
          <div className="urg-bloc__corps">
            <ul className="urg-journal">
              {(u.journal || []).map((j, i) => (
                <li key={`${j.le}-${i}`}>
                  <time>{dateIci(j.le, u.fuseau)}</time>
                  <span>
                    {ACTIONS_JOURNAL[j.action] || j.action}
                    {j.par && j.par !== 'systeme' && j.par !== 'patient' ? ` · ${j.par}` : ''}
                    {j.detail ? ` — ${j.detail}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className="urg-panneau__pied">{pied}</div>
    </aside>
  );
}
