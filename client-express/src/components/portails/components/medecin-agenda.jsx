// medecin-agenda.jsx
//
// Agenda du médecin, refonte « liste de dates + feuille du bas » (maquette
// mobile/modifications-client-express.html, section A) :
//
// 1. En arrivant : la LISTE DES DATES publiées (60 prochains jours, horizon
//    AGENDA_HORIZON_JOURS côté serveur), groupées par mois. Chaque ligne :
//    date, nombre d'heures ouvertes et de rendez-vous, périodes ouvertes,
//    étiquettes « Personnalisé » / « Ajoutez des heures » (jour sans heure).
//
// 2. Toucher une date ouvre une FEUILLE en bas de l'écran (dialogue centré
//    sur grand écran) : en haut le formulaire « Ajouter une heure » (début,
//    durée) et les raccourcis « + Matin / + Après-midi / + Soirée » ; dessous
//    les heures déjà définies, par période (libre : croix pour la retirer ;
//    réservée : cadenas). Chaque changement est ENREGISTRÉ AUSSITÔT : la date
//    devient une exception (PUT /agenda/jours/:date) ; « Semaine type » la
//    rétablit (DELETE /agenda/jours/:date). Les RDV réservés sont maintenus.
//
// 3. « Ma semaine type » (carte en haut) s'ouvre dans la même feuille : le
//    gabarit hebdomadaire par périodes (SelecteurPeriodes, « Copier vers… »),
//    enregistré en une fois (PUT /medecins/:id/disponibilites).
//
// Conventions de dates (inchangées) : creneau.date et horaire.heure_* sont des
// heures MURALES du médecin épinglées en UTC, lues par découpage de chaîne ;
// creneau.debut est l'instant réel, qui sert de jointure avec
// rdv.date_creneau (rdv_id n'est jamais exposé par la route publique).
//
// D8 (politique de fonds v2) : un rendez-vous NON PAYÉ (statut « cree ») est en
// lecture seule pour le médecin : ni identité du patient, ni motif. Il apparaît
// « En attente de paiement ».

import { useState, useEffect, useMemo, useCallback } from "react";
import PortailSidebar from "./../layouts/portail-sidebar";
import { estRdvNonPaye, estConsultationTerminee } from "./../../../utils/rdv";
import { formatHeure, grouperParPeriode, periodeDeHeure, resumeJournee, PERIODES_AGENDA } from "../../../utils/periodesAgenda";
import SelecteurPeriodes from "./agenda/selecteur-periodes";
import "./medecin-agenda.css";
import { useConfirmation, useToast } from "../../feedback";
import {
  obtenirMonProfil,
  listerHoraires,
  listerDisponibilitesMedecin,
  remplacerDisponibilitesMedecin,
  listerCreneauxAgenda,
  listerRendezVousMedecinConnecte,
  definirJourAgenda,
  retablirJourAgenda,
  JOURS_SEMAINE_AGENDA,
} from "../../../services/medecinService";
import { NOM_MARQUE } from '../../../lib/marque';

const JOURS_OUVRES = ["lundi", "mardi", "mercredi", "jeudi", "vendredi"];
const JOURS_COURTS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const JOURS_LONGS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const MOIS_LABELS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];
const MOIS_COURTS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
// L'agenda est publié sur 60 jours (AGENDA_HORIZON_JOURS côté serveur) :
// au-delà, rien à afficher ni à modifier.
const NB_JOURS = 60;
const DUREES = [
  { minutes: 30, libelle: "30 min" },
  { minutes: 60, libelle: "1 h" },
  { minutes: 120, libelle: "2 h" },
];

const cle = (jour, horaireId) => `${jour}|${horaireId}`;
const enMinutes = (heure) => {
  const [h, m] = formatHeure(heure).split(":").map(Number);
  return h * 60 + m;
};

function cleInstant(valeurISO) {
  const t = new Date(valeurISO).getTime();
  return Number.isNaN(t) ? null : t;
}

function versDateISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function nomPatient(rdv) {
  const u = rdv?.patient?.utilisateur;
  if (u && (u.prenom || u.nom)) return `${u.prenom ?? ""} ${u.nom ?? ""}`.trim();
  if (rdv?.patient?.nom_complet) return rdv.patient.nom_complet;
  return "Patient";
}

function libelleRendezVous(rdv) {
  if (!rdv) return "";
  if (estRdvNonPaye(rdv)) return "En attente de paiement";
  if (estConsultationTerminee(rdv) && (rdv.statut === "confirme" || rdv.statut === "en_attente_presence")) {
    return "Terminé";
  }
  if (rdv.statut === "en_attente_presence") return "En attente · présence";
  if (rdv.statut === "a_reprogrammer") return "À reprogrammer";
  if (rdv.statut === "conteste") return "Contesté";
  if (rdv.statut === "non_honore") return "Non honoré";
  if (rdv.type_rdv === "teleconsultation") return "Téléconsultation";
  return rdv.motif ? rdv.motif : "Consultation";
}

function libelleDateRdv(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/* ------------------------------------------------------------------ */
/* « Copier vers… » : recopie la sélection d'un jour sur d'autres jours */
/* ------------------------------------------------------------------ */
const CopieVers = ({ source, onAppliquer, onFermer }) => {
  const [cibles, setCibles] = useState(() => new Set());
  const autres = JOURS_SEMAINE_AGENDA.filter((j) => j.valeur !== source);
  const basculer = (valeur) =>
    setCibles((c) => {
      const s = new Set(c);
      if (s.has(valeur)) s.delete(valeur);
      else s.add(valeur);
      return s;
    });
  return (
    <div className="agd-copie" role="dialog" aria-label="Copier vers d'autres jours">
      <div className="agd-copie-raccourcis">
        <button type="button" onClick={() => setCibles(new Set(JOURS_OUVRES.filter((j) => j !== source)))}>
          Lun–Ven
        </button>
        <button type="button" onClick={() => setCibles(new Set(autres.map((j) => j.valeur)))}>
          Tous
        </button>
      </div>
      <div className="agd-copie-jours">
        {autres.map((j) => (
          <label key={j.valeur} className={cibles.has(j.valeur) ? "is-actif" : ""}>
            <input type="checkbox" checked={cibles.has(j.valeur)} onChange={() => basculer(j.valeur)} />
            {j.libelle.slice(0, 3)}
          </label>
        ))}
      </div>
      <div className="agd-copie-actions">
        <button type="button" className="btn btn-ghost btn-sm-aps" onClick={onFermer}>
          Annuler
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm-aps"
          disabled={cibles.size === 0}
          onClick={() => onAppliquer([...cibles])}
        >
          Copier
        </button>
      </div>
    </div>
  );
};


/* ------------------------------------------------------------------ */
/* Feuille du bas (dialogue centré sur grand écran)                     */
/* ------------------------------------------------------------------ */
const Feuille = ({ titre, sousTitre, onFermer, pied, children }) => {
  useEffect(() => {
    const echap = (e) => { if (e.key === "Escape") onFermer(); };
    window.addEventListener("keydown", echap);
    const debordement = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", echap);
      document.body.style.overflow = debordement;
    };
  }, [onFermer]);
  return (
    <div className="agl-fond" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onFermer(); }}>
      <div className="agl-feuille" role="dialog" aria-modal="true" aria-labelledby="agl-feuille-titre">
        <div className="agl-poignee" aria-hidden="true" />
        <div className="agl-feuille-tete">
          <div>
            <h2 id="agl-feuille-titre">{titre}</h2>
            {sousTitre && <small>{sousTitre}</small>}
          </div>
          <button type="button" className="agl-fermer" aria-label="Fermer" onClick={onFermer}>
            <i className="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>
        <div className="agl-feuille-corps">{children}</div>
        {pied && <div className="agl-feuille-pied">{pied}</div>}
      </div>
    </div>
  );
};

const MedecinAgenda = () => {
  const toast = useToast();
  const confirmer = useConfirmation();

  const [medecinId, setMedecinId] = useState(null);
  const [horaires, setHoraires] = useState([]);
  const [gabaritServeur, setGabaritServeur] = useState(() => new Set());
  const [gabarit, setGabarit] = useState(() => new Set());
  const [copieOuverte, setCopieOuverte] = useState(null);
  const [semaineTypeOuverte, setSemaineTypeOuverte] = useState(false);

  const [creneaux, setCreneaux] = useState([]);
  const [rendezVous, setRendezVous] = useState([]);
  const [creneauxCharges, setCreneauxCharges] = useState(false);
  const [dateOuverte, setDateOuverte] = useState(null); // iso
  const [ajout, setAjout] = useState({ debut: "", duree: 60 });
  const [nouvelles, setNouvelles] = useState(() => new Set()); // horaire_id ajoutés à l'instant

  const [chargement, setChargement] = useState(true);
  const [enregistrement, setEnregistrement] = useState(false);
  const [erreur, setErreur] = useState(null);

  const horairesTries = useMemo(
    () => [...horaires].sort((a, b) => formatHeure(a.heure_debut).localeCompare(formatHeure(b.heure_debut))),
    [horaires]
  );
  const groupes = useMemo(() => grouperParPeriode(horaires), [horaires]);
  const modifie = useMemo(
    () => gabarit.size !== gabaritServeur.size || [...gabarit].some((k) => !gabaritServeur.has(k)),
    [gabarit, gabaritServeur]
  );

  // Dates publiées : aujourd'hui + 59 jours.
  const jours = useMemo(() => {
    const auj = new Date();
    auj.setHours(0, 0, 0, 0);
    return Array.from({ length: NB_JOURS }).map((_, i) => {
      const d = new Date(auj);
      d.setDate(auj.getDate() + i);
      return {
        iso: versDateISO(d),
        date: d,
        num: d.getDate(),
        mois: MOIS_LABELS[d.getMonth()],
        moisCourt: MOIS_COURTS[d.getMonth()],
        jourCourt: JOURS_COURTS[d.getDay()],
        libelle: JOURS_LONGS[d.getDay()],
        today: i === 0,
      };
    });
  }, []);

  // 1) Profil, référentiel et semaine type.
  const chargerGabarit = useCallback(async (id) => {
    const [horairesData, disponibilitesData] = await Promise.all([
      listerHoraires(),
      listerDisponibilitesMedecin(id),
    ]);
    const cles = new Set((disponibilitesData || []).map((d) => cle(d.jour_semaine, d.horaire_id)));
    setHoraires(horairesData || []);
    setGabaritServeur(cles);
    setGabarit(new Set(cles));
  }, []);

  useEffect(() => {
    let annule = false;
    (async () => {
      try {
        const data = await obtenirMonProfil();
        const id = data?.medecin?.medecin_id ?? null;
        if (annule) return;
        setMedecinId(id);
        if (id) await chargerGabarit(id);
      } catch (err) {
        if (!annule) setErreur(err.message || "Impossible de charger votre agenda.");
      } finally {
        if (!annule) setChargement(false);
      }
    })();
    return () => {
      annule = true;
    };
  }, [chargerGabarit]);

  // 2) Créneaux réels des 60 jours et rendez-vous.
  // Pas de setState synchrone : appelée depuis un effet (react-hooks/set-state-in-effect).
  const chargerCreneaux = useCallback(() => {
    if (!medecinId) return Promise.resolve();
    return Promise.all([
      listerCreneauxAgenda(medecinId, { date_debut: jours[0].iso, date_fin: jours[jours.length - 1].iso }),
      listerRendezVousMedecinConnecte(),
    ])
      .then(([creneauxData, rdvData]) => {
        setCreneaux(creneauxData || []);
        setRendezVous((rdvData || []).filter((r) => r.statut !== "annule"));
      })
      .catch((err) => toast.erreur(err.message || "Impossible de charger vos créneaux."))
      .finally(() => setCreneauxCharges(true));
  }, [medecinId, jours, toast]);

  useEffect(() => {
    chargerCreneaux();
  }, [chargerCreneaux]);

  const rdvParInstant = useMemo(() => {
    const carte = new Map();
    rendezVous.forEach((r) => {
      const k = cleInstant(r.date_creneau);
      if (k !== null) carte.set(k, r);
    });
    return carte;
  }, [rendezVous]);

  const creneauxParJour = useMemo(() => {
    const carte = new Map();
    creneaux.forEach((c) => {
      const iso = String(c.date ?? "").slice(0, 10);
      if (!carte.has(iso)) carte.set(iso, []);
      carte.get(iso).push(c);
    });
    carte.forEach((liste) =>
      liste.sort((a, b) => formatHeure(a.horaire?.heure_debut).localeCompare(formatHeure(b.horaire?.heure_debut)))
    );
    return carte;
  }, [creneaux]);

  /* ---------------------------- Semaine type ---------------------------- */

  const selectionDuJour = (valeur) =>
    new Set(horaires.filter((h) => gabarit.has(cle(valeur, h.horaire_id))).map((h) => h.horaire_id));

  const changerJourType = (valeur, selection) => {
    setGabarit((g) => {
      const suivant = new Set([...g].filter((k) => !k.startsWith(`${valeur}|`)));
      selection.forEach((id) => suivant.add(cle(valeur, id)));
      return suivant;
    });
  };

  const copierJour = (source, cibles) => {
    const selection = selectionDuJour(source);
    cibles.forEach((c) => changerJourType(c, selection));
    setCopieOuverte(null);
    const libelle = JOURS_SEMAINE_AGENDA.find((j) => j.valeur === source)?.libelle ?? source;
    toast.info(`Horaires du ${libelle.toLowerCase()} copiés sur ${cibles.length} jour(s). Pensez à enregistrer.`);
  };

  const enregistrerSemaineType = async () => {
    if (!medecinId || enregistrement) return;
    setEnregistrement(true);
    try {
      const { disponibilites, rdv_maintenus: maintenus } = await remplacerDisponibilitesMedecin(
        medecinId,
        [...gabarit].map((k) => {
          const [jour_semaine, horaire_id] = k.split("|");
          return { jour_semaine, horaire_id };
        })
      );
      const cles = new Set(disponibilites.map((d) => cle(d.jour_semaine, d.horaire_id)));
      setGabaritServeur(cles);
      setGabarit(new Set(cles));
      toast.succes("Semaine type enregistrée : vos horaires sont publiés sur les semaines à venir.");
      if (maintenus.length > 0) {
        const apercu = maintenus.slice(0, 3).map((m) => libelleDateRdv(m.debut)).join(", ");
        toast.avertissement(
          `${maintenus.length} rendez-vous déjà réservé(s) sur des horaires retirés sont maintenus` +
            ` (${apercu}${maintenus.length > 3 ? "…" : ""}). Annulez-les depuis vos rendez-vous si besoin.`
        );
      }
      setSemaineTypeOuverte(false);
      await chargerCreneaux();
    } catch (err) {
      toast.erreur(err.message || "Impossible d'enregistrer votre semaine type.");
    } finally {
      setEnregistrement(false);
    }
  };

  // Fermer sans enregistrer garde les changements en cours (« Annuler » les efface).
  const fermerSemaineType = useCallback(() => {
    setSemaineTypeOuverte(false);
    setCopieOuverte(null);
  }, []);

  const resumeSemaineType = useMemo(() => {
    const ouverts = JOURS_SEMAINE_AGENDA.filter((j) => horaires.some((h) => gabaritServeur.has(cle(j.valeur, h.horaire_id))));
    if (!ouverts.length) return "Aucun jour ouvert : ajoutez vos horaires habituels.";
    return `${ouverts.map((j) => j.libelle.slice(0, 3) + ".").join(" ")} · ${ouverts.length} jour${ouverts.length > 1 ? "s" : ""} ouvert${ouverts.length > 1 ? "s" : ""} par semaine`;
  }, [horaires, gabaritServeur]);

  /* --------------------------- Une date précise --------------------------- */

  const resumeDate = useCallback((iso) => {
    const liste = creneauxParJour.get(iso) ?? [];
    const ouverts = liste.filter((c) => c.statut !== "bloque");
    return {
      liste,
      ouverts,
      rdv: liste.filter((c) => c.statut === "reserve").length,
      periodes: PERIODES_AGENDA.filter((p) => ouverts.some((c) => periodeDeHeure(c.horaire?.heure_debut) === p.cle)),
      personnalise: liste.some((c) => c.origine === "manuel"),
    };
  }, [creneauxParJour]);

  const jourOuvert = dateOuverte ? jours.find((j) => j.iso === dateOuverte) : null;
  const resumeOuvert = dateOuverte ? resumeDate(dateOuverte) : null;
  const selectionOuverte = useMemo(
    () => new Set((resumeOuvert?.ouverts ?? []).map((c) => c.horaire_id)),
    [resumeOuvert]
  );
  // Heures du référentiel encore fermées ce jour-là (choix « Début »).
  const debutsPossibles = horairesTries.filter((h) => !selectionOuverte.has(h.horaire_id));
  const debutChoisi = debutsPossibles.some((h) => h.horaire_id === ajout.debut) ? ajout.debut : debutsPossibles[0]?.horaire_id ?? "";

  const ouvrirDate = (iso) => {
    setNouvelles(new Set());
    setAjout((a) => ({ ...a, debut: "" }));
    setDateOuverte(iso);
  };
  const fermerDate = useCallback(() => setDateOuverte(null), []);

  // Enregistre aussitôt la nouvelle sélection d'heures de la date ouverte.
  const enregistrerDate = async (selection, messageSucces, ajoutees = []) => {
    if (!medecinId || !jourOuvert || enregistrement) return;
    setEnregistrement(true);
    try {
      const r = await definirJourAgenda(medecinId, jourOuvert.iso, [...selection]);
      await chargerCreneaux();
      setNouvelles(new Set(ajoutees));
      toast.succes(messageSucces);
      if (r?.maintenus > 0) toast.avertissement(`${r.maintenus} rendez-vous déjà réservé(s) ce jour-là sont maintenus.`);
    } catch (err) {
      toast.erreur(err.message || "Impossible d'enregistrer cette journée.");
    } finally {
      setEnregistrement(false);
    }
  };

  const ajouterHeures = (ids) => {
    const neuves = ids.filter((id) => !selectionOuverte.has(id));
    if (!neuves.length) {
      toast.info("Ces heures sont déjà ouvertes.");
      return;
    }
    const n = neuves.length;
    enregistrerDate(new Set([...selectionOuverte, ...neuves]), `${n} heure${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""} · enregistré`, neuves);
  };

  const ajouterDepuisFormulaire = () => {
    const debut = horairesTries.find((h) => h.horaire_id === debutChoisi);
    if (!debut) return;
    const de = enMinutes(debut.heure_debut);
    const a = de + Number(ajout.duree);
    ajouterHeures(horairesTries.filter((h) => enMinutes(h.heure_debut) >= de && enMinutes(h.heure_debut) < a).map((h) => h.horaire_id));
  };

  const retirerHeure = (horaireId) => {
    const suivante = new Set(selectionOuverte);
    suivante.delete(horaireId);
    enregistrerDate(suivante, "Heure retirée · enregistré");
  };

  const retablirDate = async () => {
    if (!medecinId || !jourOuvert || enregistrement) return;
    const ok = await confirmer({
      titre: "Revenir à la semaine type",
      message: `${jourOuvert.libelle} ${jourOuvert.num} ${jourOuvert.mois} reprendra les horaires de votre semaine type.\nLes rendez-vous déjà réservés sont conservés.`,
      labelConfirmer: "Rétablir",
      variante: "avertissement",
    });
    if (!ok) return;
    setEnregistrement(true);
    try {
      await retablirJourAgenda(medecinId, jourOuvert.iso);
      await chargerCreneaux();
      setNouvelles(new Set());
      toast.succes(`${jourOuvert.libelle} ${jourOuvert.num} ${jourOuvert.mois} suit de nouveau votre semaine type.`);
    } catch (err) {
      toast.erreur(err.message || "Impossible de rétablir cette journée.");
    } finally {
      setEnregistrement(false);
    }
  };

  const ligneHeure = (c) => {
    const reserve = c.statut === "reserve";
    const k = cleInstant(c.debut);
    const rdv = reserve && k !== null ? rdvParInstant.get(k) : undefined;
    const nonPaye = rdv ? estRdvNonPaye(rdv) : false;
    let statut = { cls: "is-libre", texte: "Libre" };
    if (reserve) statut = nonPaye ? { cls: "is-attente", texte: "En attente de paiement" } : { cls: "is-pris", texte: "Réservé" };
    return (
      <li key={c.creneau_id} className={`agl-heure ${nouvelles.has(c.horaire_id) ? "is-nouvelle" : ""}`}>
        <b>{formatHeure(c.horaire?.heure_debut)} – {formatHeure(c.horaire?.heure_fin)}</b>
        <span className={`agl-statut ${statut.cls}`}>{statut.texte}</span>
        {reserve && !nonPaye && (
          <span className="agl-qui">
            {rdv?.type_rdv === "teleconsultation" && <i className="fa-solid fa-video" aria-hidden="true"></i>} {rdv ? nomPatient(rdv) : "Patient"}
            {rdv && libelleRendezVous(rdv) !== "Téléconsultation" && ` · ${libelleRendezVous(rdv)}`}
          </span>
        )}
        {reserve ? (
          <span className="agl-cadenas" title="Heure réservée : non modifiable"><i className="fa-solid fa-lock" aria-hidden="true"></i></span>
        ) : (
          <button type="button" className="agl-retirer" aria-label={`Retirer ${formatHeure(c.horaire?.heure_debut)}`}
            disabled={enregistrement} onClick={() => retirerHeure(c.horaire_id)}>
            <i className="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        )}
      </li>
    );
  };

  /* -------------------------------- Rendu -------------------------------- */

  let moisCourant = -1;
  const lignes = [];
  jours.forEach((jour) => {
    if (jour.date.getMonth() !== moisCourant) {
      moisCourant = jour.date.getMonth();
      lignes.push(<li key={`m-${jour.iso}`} className="agl-mois">{jour.mois} {jour.date.getFullYear()}</li>);
    }
    const r = resumeDate(jour.iso);
    const n = r.ouverts.length;
    lignes.push(
      <li key={jour.iso}>
        <button type="button" className={`agl-date ${jour.today ? "is-today" : ""} ${n ? "" : "is-vide"}`} onClick={() => ouvrirDate(jour.iso)}>
          <span className="agl-badge" aria-hidden="true">
            <small>{jour.moisCourt}</small>
            <b>{jour.num}</b>
            <em>{jour.jourCourt}</em>
          </span>
          <span className="agl-info">
            <b>{jour.today ? "Aujourd'hui" : `${jour.libelle} ${jour.num} ${jour.mois}`}</b>
            <small>
              {n ? `${n} heure${n > 1 ? "s" : ""} ouverte${n > 1 ? "s" : ""}${r.rdv ? ` · ${r.rdv} RDV` : ""}` : "Aucune heure ouverte"}
            </small>
            <span className="agl-pastilles">
              {n
                ? r.periodes.map((p) => <span key={p.cle} className="agl-pastille">{p.libelle}</span>)
                : <span className="agl-pastille is-alerte"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Ajoutez des heures</span>}
              {r.rdv > 0 && <span className="agl-pastille is-rdv">{r.rdv} RDV</span>}
              {r.personnalise && <span className="agl-pastille is-perso">Personnalisé</span>}
            </span>
          </span>
          <i className="fa-solid fa-chevron-right agl-chevron" aria-hidden="true"></i>
        </button>
      </li>
    );
  });

  return (
    <div className="container-aps">
      <div className="portail-shell">
        <main className="portail-main agd">
          <header className="portail-head">
            <div>
              <span className="eyebrow">Espace médecin</span>
              <h1>Mon agenda</h1>
              <p>Touchez une date pour ajouter ou retirer des heures. Chaque heure ouverte est proposée aux patients.</p>
            </div>
          </header>

          {erreur && (
            <div className="alert alert-danger" role="alert">
              {erreur}
            </div>
          )}

          {chargement ? (
            <div className="agd-carte agd-chargement">Chargement de votre agenda…</div>
          ) : (
            <>
              <button type="button" className="agl-type" onClick={() => setSemaineTypeOuverte(true)}>
                <span className="agl-type-ic" aria-hidden="true"><i className="fa-solid fa-repeat"></i></span>
                <span className="agl-type-texte">
                  <b>Ma semaine type</b>
                  <small>{resumeSemaineType}</small>
                </span>
                <span className="agl-type-lien">Modifier</span>
              </button>

              <ul className={`agl-liste ${creneauxCharges ? "" : "is-chargement"}`} aria-busy={!creneauxCharges}>
                {lignes}
              </ul>

              <section className="agd-bon-a-savoir">
                <h3>
                  <i className="fa-solid fa-circle-info" aria-hidden="true"></i> Bon à savoir
                </h3>
                <ul>
                  <li>Seuls les créneaux libres sont visibles des patients ; un créneau demandé disparaît aussitôt.</li>
                  <li>Sans paiement dans le délai fixé par {NOM_MARQUE}, la demande est annulée et le créneau redevient libre.</li>
                  <li>Un créneau déjà réservé n'est jamais fermé : annulez d'abord le rendez-vous si nécessaire.</li>
                </ul>
              </section>
            </>
          )}
        </main>

        <PortailSidebar />
      </div>

      {/* ===================== Feuille : une date ===================== */}
      {jourOuvert && resumeOuvert && (
        <Feuille
          titre={`${jourOuvert.libelle} ${jourOuvert.num} ${jourOuvert.mois}`}
          sousTitre={`${resumeOuvert.ouverts.length} heure${resumeOuvert.ouverts.length > 1 ? "s" : ""} ouverte${resumeOuvert.ouverts.length > 1 ? "s" : ""} · ${resumeOuvert.rdv} rendez-vous${resumeOuvert.personnalise ? " · personnalisé" : ""}`}
          onFermer={fermerDate}
          pied={
            <>
              {resumeOuvert.personnalise && (
                <button type="button" className="btn btn-ghost btn-sm-aps" disabled={enregistrement} onClick={retablirDate}>
                  <i className="fa-solid fa-rotate-left" aria-hidden="true"></i> Semaine type
                </button>
              )}
              <span className="agd-espace"></span>
              <button type="button" className="btn btn-primary btn-sm-aps" onClick={fermerDate}>Fermer</button>
            </>
          }
        >
          <div className="agl-form">
            <div className="agl-form-titre"><i className="fa-solid fa-plus" aria-hidden="true"></i> Ajouter une heure</div>
            {debutsPossibles.length ? (
              <>
                <div className="agl-form-ligne">
                  <label>
                    Début
                    <select value={debutChoisi} disabled={enregistrement} onChange={(e) => setAjout((a) => ({ ...a, debut: e.target.value }))}>
                      {debutsPossibles.map((h) => <option key={h.horaire_id} value={h.horaire_id}>{formatHeure(h.heure_debut)}</option>)}
                    </select>
                  </label>
                  <label>
                    Durée
                    <select value={ajout.duree} disabled={enregistrement} onChange={(e) => setAjout((a) => ({ ...a, duree: Number(e.target.value) }))}>
                      {DUREES.map((d) => <option key={d.minutes} value={d.minutes}>{d.libelle}</option>)}
                    </select>
                  </label>
                  <button type="button" className="btn btn-primary btn-sm-aps" disabled={enregistrement || !debutChoisi} onClick={ajouterDepuisFormulaire}>
                    <i className="fa-solid fa-plus" aria-hidden="true"></i> Ajouter
                  </button>
                </div>
                <div className="agl-rapides">
                  {groupes.map((g) => (
                    <button key={g.cle} type="button" disabled={enregistrement} onClick={() => ajouterHeures(g.horaires.map((h) => h.horaire_id))}>
                      <i className={`fa-solid ${g.icone}`} aria-hidden="true"></i> + {g.libelle}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="agl-plein">Toutes les heures de la journée sont déjà ouvertes.</p>
            )}
          </div>

          <div className="agl-sous-titre">Heures de ce jour</div>
          {resumeOuvert.ouverts.length ? (
            PERIODES_AGENDA.map((p) => {
              const duGroupe = resumeOuvert.ouverts.filter((c) => periodeDeHeure(c.horaire?.heure_debut) === p.cle);
              if (!duGroupe.length) return null;
              return (
                <div key={p.cle}>
                  <div className="agl-periode">
                    <i className={`fa-solid ${p.icone}`} aria-hidden="true"></i> {p.libelle}
                    <span>{duGroupe.length} heure{duGroupe.length > 1 ? "s" : ""}</span>
                  </div>
                  <ul className="agl-heures">{duGroupe.map(ligneHeure)}</ul>
                </div>
              );
            })
          ) : (
            <div className="agl-vide">
              <i className="fa-regular fa-calendar-xmark" aria-hidden="true"></i>
              Aucune heure ce jour-là.<br />Ajoutez-en avec le formulaire ci-dessus.
            </div>
          )}
        </Feuille>
      )}

      {/* ===================== Feuille : semaine type ===================== */}
      {semaineTypeOuverte && (
        <Feuille
          titre="Ma semaine type"
          sousTitre="Ces horaires se répètent chaque semaine. Cochez une période, puis affinez si besoin."
          onFermer={fermerSemaineType}
          pied={
            <>
              {modifie && (
                <span className="agl-non-enregistre">
                  <i className="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Non enregistré
                </span>
              )}
              <span className="agd-espace"></span>
              <button
                type="button"
                className="btn btn-ghost btn-sm-aps"
                disabled={enregistrement}
                onClick={() => { setGabarit(new Set(gabaritServeur)); setSemaineTypeOuverte(false); }}
              >
                Annuler
              </button>
              <button type="button" className="btn btn-primary btn-sm-aps" disabled={!modifie || enregistrement} onClick={enregistrerSemaineType}>
                <i className="fa-solid fa-check" aria-hidden="true"></i> {enregistrement ? "Enregistrement…" : "Enregistrer"}
              </button>
            </>
          }
        >
          <div className="agd-semaine">
            {JOURS_SEMAINE_AGENDA.map((j) => {
              const selection = selectionDuJour(j.valeur);
              return (
                <div key={j.valeur} className={`agd-jour ${selection.size === 0 ? "is-ferme" : ""}`}>
                  <div className="agd-jour-nom">
                    <strong>{j.libelle}</strong>
                    <small>{resumeJournee(groupes, selection)}</small>
                  </div>
                  <SelecteurPeriodes
                    groupes={groupes}
                    selection={selection}
                    onChange={(s) => changerJourType(j.valeur, s)}
                    disabled={enregistrement}
                  />
                  <div className="agd-jour-actions">
                    <button
                      type="button"
                      className="agd-lien"
                      disabled={enregistrement || selection.size === 0}
                      onClick={() => setCopieOuverte((v) => (v === j.valeur ? null : j.valeur))}
                      aria-expanded={copieOuverte === j.valeur}
                    >
                      <i className="fa-regular fa-copy" aria-hidden="true"></i> Copier vers…
                    </button>
                    {copieOuverte === j.valeur && (
                      <CopieVers
                        source={j.valeur}
                        onAppliquer={(cibles) => copierJour(j.valeur, cibles)}
                        onFermer={() => setCopieOuverte(null)}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Feuille>
      )}
    </div>
  );
};

export default MedecinAgenda;
