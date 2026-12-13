// patient-rdv.jsx
//
// Pendant "espace patient" de medecin-rdv.jsx : mêmes onglets, même
// structure de carte/modale et même styles (portail-medecin.css),
// mais côté patient/parent — celui qui a pris rendez-vous — au lieu
// du médecin qui le reçoit.
//
// Différences volontaires par rapport à medecin-rdv.jsx :
//   - listerRendezVousPatientConnecte (au lieu de ...Medecin...) :
//     le serveur scope de toute façon la réponse au profil patient
//     du token, cette variante ne fait que documenter l'intention.
//   - Pas d'accepter/refuser (c'est le médecin qui valide) : le
//     patient peut uniquement ANNULER une demande en attente ou un
//     rendez-vous confirmé à venir.
//   - Le libellé et l'avatar affichés sont ceux du MÉDECIN (nomMedecin
//     au lieu de nomPatient), puisque c'est lui l'interlocuteur du
//     patient dans cette liste.
//   - Bouton "Rejoindre la visio" (au lieu de "Démarrer la visio") sur
//     les téléconsultations à venir — réutilise le même VisioModal /
//     ConsultationRoom, seul le nom affiché en tête de modale change
//     (celui du médecin plutôt que celui du patient).
//
// Politique de fonds v2 (voir GUIDE_FRONT_POLITIQUE_FONDS_V2.md) :
//   - B3 : avertissement financier AVANT l'annulation (AvertissementAnnulation)
//     et résultat réel renvoyé par le serveur APRÈS (resumerAnnulation, toast
//     de 9 s) ;
//   - B4 : statut « a_reprogrammer » (deux absents) — chip dédié, bandeau
//     d'alerte, panneau de reprogrammation (48 h), pas de visio ni d'itinéraire ;
//   - facture : bouton « Facture » dans le détail d'un RDV payé (À venir / Passés) ->
//     card FactureRdv (GET /paiement/rendez-vous/:id/facture) avec « Télécharger » ;
//   - remboursement (D3) : la commission APS patient n'est jamais rendue, sauf médecin
//     fautif ; les frais d'envoi non plus. La réponse d'annulation est filtrée par rôle
//     (D7) : le patient ne voit jamais la part médecin ;
//   - un RDV « cree » est NON PAYÉ : il attend le PAIEMENT du patient (le médecin ne peut
//     ni le confirmer ni l'annuler, D8) et non plus une « confirmation du médecin » ;
//   - le client n'invente aucun montant : il affiche ce que le serveur renvoie.
//
// Code de fin de consultation & libération différée des fonds (T heures) :
//   - RDV PHYSIQUE à venir : carte « Votre code de consultation » (code_unique, 6
//     caractères, secret du patient) + bouton « Copier » + avertissement : ne le
//     donner au médecin qu'à la FIN de la consultation (c'est lui qui le saisit
//     pour clôturer le rendez-vous) ;
//   - une fois la fin constatée (`termine_le`), le RDV passe dans « Passés » avec
//     « Fonds libérés au médecin le jj/mm à hh:mm » (`liberation_prevue_le`) et le
//     rappel que le patient peut contester avant cette date.
import { useState, useEffect, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import PatientPortailSidebar from "./../layouts/patient.portail-sidebar";
import VisioModal from "./visio-modal";
import MotifAnnulationModal from "./motif-annulation-modal";
import AvertissementAnnulation from "./avertissement-annulation";
import ReprogrammationPanel from "./reprogrammation-panel";
import {
  listerRendezVousPatientConnecte,
  MOTIFS_ANNULATION_PATIENT,
} from "./../../../services/medecinService";
import { annulerRendezVousDetaille } from "./../../../services/fondsService";
import { resumerAnnulation } from "./../../../utils/fonds";
import { useAuth } from "./../../../context/AuthContext";
import { useToast } from "../../feedback";
import {
  categoriserRdv,
  fondsEnAttenteDeLiberation,
  formaterDateLiberation,
  lieuAPreciser,
  visioLancee,
  INTERVALLE_ATTENTE_VISIO_MS,
} from "./../../../utils/rdv";
import ContestationRdv from "./contestation-rdv";
import AvisAFaire from "../../avis/AvisAFaire";
import PaiementMobileMoney from "./../../paiement/PaiementMobileMoney";
import ChoixMoyenPaiement from "./../../paiement/ChoixMoyenPaiement";
import { FactureRdv } from "./../../paiement/FactureRecapitulative";

// ─── Helpers de formatage ─────────────────────────────────────
const TYPE_RDV_LABEL = {
  physique: "Consultation physique",
  teleconsultation: "Téléconsultation",
};

/**
 * Formate une date ISO en libellé lisible : "Auj.", "Demain", "Lun 25", etc.
 */
function formaterDateRelative(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  const maintenant = new Date();
  const aujourdhui = new Date(
    maintenant.getFullYear(),
    maintenant.getMonth(),
    maintenant.getDate()
  );
  const jour = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffJours = Math.round((jour - aujourdhui) / (1000 * 60 * 60 * 24));

  if (diffJours === 0) return "Auj.";
  if (diffJours === 1) return "Demain";
  if (diffJours === -1) return "Hier";

  return date.toLocaleDateString("fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function formaterHeure(isoString) {
  if (!isoString) return "";
  return new Date(isoString).toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function extraireInitiales(nom) {
  if (!nom) return "?";
  return nom
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");
}

/**
 * Extrait le nom complet du médecin depuis un objet rendez-vous.
 * Le backend (rendezVous.controller.js, INCLUSION_NOMS_RDV) joint
 * medecin.utilisateur.{nom,prenom} — on gère aussi les variantes
 * (nom_complet, ou prenom/nom directement sur medecin) au cas où la
 * forme de la réponse évolue côté serveur.
 */
function nomMedecin(rdv) {
  const utilisateur = rdv.medecin?.utilisateur;
  if (utilisateur?.prenom && utilisateur?.nom)
    return `Dr ${utilisateur.prenom} ${utilisateur.nom}`;
  if (rdv.medecin?.nom_complet) return `Dr ${rdv.medecin.nom_complet}`;
  if (rdv.medecin?.prenom && rdv.medecin?.nom)
    return `Dr ${rdv.medecin.prenom} ${rdv.medecin.nom}`;
  if (rdv.medecin_id) return `Médecin #${String(rdv.medecin_id).slice(0, 8)}`;
  return "Médecin inconnu";
}

const PatientRdv = () => {
  // status: 'loading' (session en cours de restauration) |
  // 'authenticated' | 'unauthenticated' — voir AuthContext.jsx.
  const { user, status } = useAuth();
  const estPatient = status === "authenticated" && user?.role === "patient";

  const [activeTab, setActiveTab] = useState("avenir");
  const toast = useToast();

  // ─── État des rendez-vous ───────────────────────────────────
  const [rendezVous, setRendezVous] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState(null);
  const [actionEnCours, setActionEnCours] = useState(null); // id du RDV en cours de traitement

  // ─── Pop-up de détails d'une consultation ───────────────────
  const [detailRdv, setDetailRdv] = useState(null); // { rdv, categorie } | null
  const ouvrirDetail = (rdv, categorie) => setDetailRdv({ rdv, categorie });
  const fermerDetail = () => setDetailRdv(null);

  // ─── Modale de téléconsultation (visio) ──────────────────────
  const [visioRdv, setVisioRdv] = useState(null); // rdv | null
  const ouvrirVisio = (rdv) => {
    fermerDetail();
    setVisioRdv(rdv);
  };
  const fermerVisio = () => setVisioRdv(null);

  useEffect(() => {
    if (!detailRdv) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") fermerDetail();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [detailRdv]);

  // ─── Facture d'un RDV payé ───────────────────────────────────
  const [factureRdv, setFactureRdv] = useState(null); // rdv | null
  const ouvrirFacture = (rdv) => {
    fermerDetail();
    setFactureRdv(rdv);
  };
  const fermerFacture = () => setFactureRdv(null);

  useEffect(() => {
    if (!factureRdv) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") setFactureRdv(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [factureRdv]);

  // Durée optionnelle : un résumé financier (annulation) doit rester lisible
  // plus longtemps qu'un simple message de confirmation.

  // ─── Code de consultation : copie dans le presse-papiers ────
  const [codeCopieRdvId, setCodeCopieRdvId] = useState(null);
  const copierCode = async (rdv) => {
    if (!rdv?.code_unique) return;
    try {
      await navigator.clipboard.writeText(rdv.code_unique);
    } catch {
      /* ignore — certains navigateurs/contextes bloquent l'API clipboard */
    }
    setCodeCopieRdvId(rdv.rdv_id);
    setTimeout(() => setCodeCopieRdvId((id) => (id === rdv.rdv_id ? null : id)), 1800);
  };

  // ─── Contestation pendant le délai T ────────────────────────
  // Le RDV passe « conteste » (onglet « Annulés », mention « Contesté ») ; la
  // libération différée l'ignore, les fonds restent en séquestre.
  const apresContestation = (rdvId) => {
    setRendezVous((prev) =>
      prev.map((r) =>
        r.rdv_id === rdvId ? { ...r, statut: "conteste", liberation_prevue_le: null } : r
      )
    );
    fermerDetail();
    toast.succes(
      "Consultation contestée. Les fonds restent bloqués et ne seront pas versés au médecin.",
      { duree: 7000 }
    );
    chargerRendezVous();
  };

  // ─── Paiement d'un RDV « cree » (en attente de paiement) ────
  const [choixRdv, setChoixRdv] = useState(null); // rdv | null : pop-up de choix du moyen de paiement
  const [momoRdv, setMomoRdv] = useState(null); // rdv | null
  const ouvrirChoixPaiement = (rdv) => {
    fermerDetail();
    setChoixRdv(rdv);
  };

  // ─── Chargement initial ─────────────────────────────────────
  // Rechargement déclenché par l'utilisateur (bouton « Réessayer », fermeture
  // de la modale Mobile Money) : on réaffiche l'état de chargement.
  const chargerRendezVous = useCallback(async () => {
    setChargement(true);
    setErreur(null);
    try {
      const data = await listerRendezVousPatientConnecte();
      setRendezVous(Array.isArray(data) ? data : []);
    } catch (err) {
      setErreur(err.message || "Impossible de charger vos rendez-vous.");
      setRendezVous([]);
    } finally {
      setChargement(false);
    }
  }, []);

  // Chargement initial : récupération inline dans l'effet, avec setState
  // uniquement après l'await (chargement vaut déjà true et erreur null au
  // montage), et annulation si le composant est démonté entre-temps.
  useEffect(() => {
    if (!estPatient) return undefined;
    let annule = false;
    (async () => {
      try {
        const data = await listerRendezVousPatientConnecte();
        if (!annule) setRendezVous(Array.isArray(data) ? data : []);
      } catch (err) {
        if (!annule) {
          setErreur(err.message || "Impossible de charger vos rendez-vous.");
          setRendezVous([]);
        }
      } finally {
        if (!annule) setChargement(false);
      }
    })();
    return () => { annule = true; };
  }, [estPatient]);

  // ─── Visio en attente du médecin : relecture silencieuse ─────
  // Le bouton « Rejoindre la visio » reste grisé tant que le médecin n'a pas
  // lancé la visio ; on relit donc les RDV pour l'activer sans recharger.
  const visioEnAttente = useMemo(
    () =>
      rendezVous.some(
        (r) =>
          r.type_rdv === "teleconsultation" &&
          r.statut !== "a_reprogrammer" &&
          categoriserRdv(r) === "avenir"
      ),
    [rendezVous]
  );
  useEffect(() => {
    if (!estPatient || !visioEnAttente) return undefined;
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const data = await listerRendezVousPatientConnecte();
        if (Array.isArray(data)) setRendezVous(data);
      } catch {
        // Silencieux : nouvel essai au prochain tour.
      }
    }, INTERVALLE_ATTENTE_VISIO_MS);
    return () => clearInterval(t);
  }, [estPatient, visioEnAttente]);

  /** « Rejoindre la visio », grisé tant que le médecin ne l'a pas lancée. */
  const renderBoutonVisio = (rdv, { stopPropagation = false } = {}) => {
    const lancee = visioLancee(rdv);
    return (
      <button
        type="button"
        className={`btn btn-sm-aps ${lancee ? "btn-primary" : "btn-visio-attente"}`}
        disabled={!lancee}
        title={lancee ? undefined : "Le médecin n'a pas encore lancé la visio"}
        onClick={(e) => {
          if (stopPropagation) e.stopPropagation();
          if (lancee) ouvrirVisio(rdv);
        }}
      >
        <i className="fa-solid fa-video"></i>{" "}
        {lancee ? "Rejoindre la visio" : "En attente du médecin"}
      </button>
    );
  };

  // ─── Répartition par onglet ─────────────────────────────────
  const rdvParCategorie = useMemo(() => {
    const categories = { avenir: [], attente: [], passes: [], annules: [] };
    for (const rdv of rendezVous) {
      const cat = categoriserRdv(rdv);
      if (categories[cat]) categories[cat].push(rdv);
    }
    // Tri : les plus proches en premier pour avenir/attente,
    // les plus récents en premier pour passes/annules
    categories.avenir.sort(
      (a, b) => new Date(a.date_creneau) - new Date(b.date_creneau)
    );
    categories.attente.sort(
      (a, b) => new Date(a.date_creneau) - new Date(b.date_creneau)
    );
    categories.passes.sort(
      (a, b) => new Date(b.date_creneau) - new Date(a.date_creneau)
    );
    categories.annules.sort(
      (a, b) => new Date(b.date_creneau) - new Date(a.date_creneau)
    );
    return categories;
  }, [rendezVous]);

  // ─── Statistiques dynamiques ────────────────────────────────
  const stats = useMemo(() => {
    const aujourdhui = new Date();
    aujourdhui.setHours(0, 0, 0, 0);
    const finJournee = new Date(aujourdhui);
    finJournee.setDate(finJournee.getDate() + 1);

    const debutSemaine = new Date(aujourdhui);
    debutSemaine.setDate(debutSemaine.getDate() - debutSemaine.getDay() + 1);
    const finSemaine = new Date(debutSemaine);
    finSemaine.setDate(finSemaine.getDate() + 7);

    // « a_reprogrammer » reste dans « À venir » mais son créneau initial est
    // passé : on l'exclut des compteurs de la journée / semaine / visio.
    const avenirPlanifies = rdvParCategorie.avenir.filter(
      (r) => r.statut !== "a_reprogrammer"
    );

    const aujourdhuiCount = avenirPlanifies.filter((r) => {
      const d = new Date(r.date_creneau);
      return d >= aujourdhui && d < finJournee;
    }).length;

    const semaineCount = avenirPlanifies.filter((r) => {
      const d = new Date(r.date_creneau);
      return d >= aujourdhui && d < finSemaine;
    }).length;

    const teleconsultations = avenirPlanifies.filter(
      (r) => r.type_rdv === "teleconsultation"
    ).length;

    return [
      {
        label: "RDV aujourd'hui",
        value: aujourdhuiCount,
        icon: "fa-calendar-day",
        tint: "primary",
      },
      {
        label: "En attente de paiement",
        value: rdvParCategorie.attente.length,
        icon: "fa-hourglass-half",
        tint: "gold",
      },
      {
        label: "Cette semaine",
        value: semaineCount,
        icon: "fa-calendar-week",
        tint: "teal",
      },
      {
        label: "Téléconsultations",
        value: teleconsultations,
        icon: "fa-video",
        tint: "violet",
      },
    ];
  }, [rdvParCategorie]);

  // ─── Action annuler (seule action côté patient) ─────────────
  // Le patient ne peut ni "accepter" ni "refuser" (c'est le rôle du
  // médecin) : il peut uniquement annuler une demande en attente ou
  // un rendez-vous déjà confirmé à venir.
  // Le serveur exige un motif d'annulation (400 sinon) : on ouvre donc
  // une modale qui le collecte, au lieu d'un simple window.confirm().
  // La modale affiche d'abord la conséquence financière (AvertissementAnnulation),
  // puis le toast final restitue le résultat réel décidé par le serveur.
  const [rdvAAnnuler, setRdvAAnnuler] = useState(null); // rdv_id | null
  const annuler = (id) => setRdvAAnnuler(id);
  const fermerAnnulation = () => {
    if (!actionEnCours) setRdvAAnnuler(null);
  };

  const confirmerAnnulation = async ({ motif, commentaire }) => {
    const id = rdvAAnnuler;
    if (!id) return;
    setActionEnCours(id);
    try {
      const data = await annulerRendezVousDetaille(id, { motif, commentaire });
      setRendezVous((prev) =>
        prev.map((r) => (r.rdv_id === id ? { ...r, statut: "annule" } : r))
      );
      setRdvAAnnuler(null);
      toast.succes(resumerAnnulation(data, "patient"), { duree: 9000 });
    } catch (err) {
      setRdvAAnnuler(null);
      toast.erreur(err.message || "Impossible d'annuler le RDV.");
    } finally {
      setActionEnCours(null);
    }
  };

  const tabs = [
    { key: "avenir", label: "À venir", count: rdvParCategorie.avenir.length },
    { key: "attente", label: "En attente", count: rdvParCategorie.attente.length },
    { key: "passes", label: "Passés", count: rdvParCategorie.passes.length },
    { key: "annules", label: "Annulés", count: rdvParCategorie.annules.length },
  ];

  // ─── Rendu d'un RDV (mutualisé) ────────────────────────────
  const renderRdvItem = (rdv, categorie) => {
    const medecin = nomMedecin(rdv);
    const heure = formaterHeure(rdv.date_creneau);
    const date = formaterDateRelative(rdv.date_creneau);
    const typeLabel = TYPE_RDV_LABEL[rdv.type_rdv] || rdv.type_rdv;
    const typeIcon =
      rdv.type_rdv === "teleconsultation"
        ? "fa-video"
        : "fa-stethoscope";
    // Pas de visio pour « a_reprogrammer » : le créneau initial est passé.
    const peutRejoindreVisio =
      categorie === "avenir" &&
      rdv.type_rdv === "teleconsultation" &&
      rdv.statut !== "a_reprogrammer";

    return (
      <article
        key={rdv.rdv_id}
        className={`rdv-item ${categorie === "attente" && rdv.statut === "cree" ? "is-pending" : ""}`}
        onClick={() => ouvrirDetail(rdv, categorie)}
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            ouvrirDetail(rdv, categorie);
          }
        }}
      >
        <div className="rdv-time">
          <span className="t">{heure}</span>
          <span className="d">{date}</span>
        </div>
        <div className="rdv-body">
          <h3>{medecin}</h3>
          <div className="rdv-meta">
            <span>
              <i className={`fa-solid ${typeIcon}`}></i>
              {typeLabel}
            </span>
            {rdv.statut === "a_reprogrammer" && (
              <span className="chip chip-st-attente">
                <i className="fa-solid fa-calendar-xmark"></i> À reprogrammer
              </span>
            )}
            {lieuAPreciser(rdv) && (
              <span className="chip chip-st-attente">
                <i className="fa-solid fa-location-dot"></i> Lieu en attente du médecin
              </span>
            )}
            {fondsEnAttenteDeLiberation(rdv) && (
              <span className="chip chip-st-confirme">
                <i className="fa-solid fa-hourglass-half"></i> Fonds libérés le{" "}
                {formaterDateLiberation(rdv.liberation_prevue_le)}
              </span>
            )}
          </div>
        </div>
        {peutRejoindreVisio && (
          // Bouton grisé : le clic ne doit pas non plus ouvrir le détail.
          <span onClick={(e) => e.stopPropagation()}>
            {renderBoutonVisio(rdv, { stopPropagation: true })}
          </span>
        )}
        <i className="fa-solid fa-chevron-right rdv-chevron" aria-hidden="true"></i>
      </article>
    );
  };

  // ─── Pop-up de détails d'une consultation ───────────────────
  const renderDetailModal = () => {
    if (!detailRdv) return null;
    const { categorie } = detailRdv;
    // Version relue (la visio peut avoir été lancée depuis l'ouverture).
    const rdv = rendezVous.find((r) => r.rdv_id === detailRdv.rdv.rdv_id) || detailRdv.rdv;

    const medecin = nomMedecin(rdv);
    const initials = extraireInitiales(medecin);
    const heure = formaterHeure(rdv.date_creneau);
    const dateComplete = rdv.date_creneau
      ? new Date(rdv.date_creneau).toLocaleDateString("fr-FR", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      : "";
    const typeLabel = TYPE_RDV_LABEL[rdv.type_rdv] || rdv.type_rdv;
    const isTeleconsultation = rdv.type_rdv === "teleconsultation";
    // RDV physique : lieu saisi par le médecin à l'acceptation (après paiement).
    const lieu = isTeleconsultation
      ? "Téléconsultation"
      : rdv.lieu_rdv || (rdv.statut === "confirme" ? "Le médecin va préciser le lieu" : "À préciser");
    const lieuIcon = isTeleconsultation ? "fa-video" : "fa-location-dot";
    const typeIcon = isTeleconsultation ? "fa-video" : "fa-stethoscope";
    const peutAnnuler =
      (categorie === "attente" || categorie === "avenir") &&
      rdv.statut !== "annule";
    // Code de consultation : RDV physique payé, à venir, dont la fin n'est pas constatée.
    const afficheCode =
      categorie === "avenir" &&
      !isTeleconsultation &&
      rdv.statut !== "a_reprogrammer" &&
      Boolean(rdv.code_unique);
    const fondsEnAttente = fondsEnAttenteDeLiberation(rdv);

    return (
      <div className="rdv-modal-overlay" onClick={fermerDetail}>
        <div
          className="rdv-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rdv-modal-title"
          onClick={(e) => e.stopPropagation()}
        >
          <button className="rdv-modal-close" onClick={fermerDetail} aria-label="Fermer">
            <i className="fa-solid fa-xmark"></i>
          </button>

          <div className="rdv-modal-head">
            <div className="rdv-modal-avatar">{initials}</div>
            <div className="rdv-modal-heading">
              <h3 id="rdv-modal-title">{medecin}</h3>
              <span className="rdv-modal-type">
                <i className={`fa-solid ${typeIcon}`}></i> {typeLabel}
              </span>
            </div>
          </div>

          <div className="rdv-modal-status">
            {categorie === "attente" && rdv.statut === "cree" && (
              <span className="chip chip-st-attente">
                <i className="fa-solid fa-hourglass-half"></i>{" "}
                {rdv.phase_demande && rdv.phase_demande !== "paiement" ? "En attente du médecin" : "En attente de paiement"}
              </span>
            )}
            {categorie === "avenir" && rdv.statut !== "a_reprogrammer" && (
              <span className="chip chip-st-confirme">
                <i className="fa-solid fa-circle-check"></i> Confirmé
              </span>
            )}
            {rdv.statut === "a_reprogrammer" && (
              <span className="chip chip-st-attente">
                <i className="fa-solid fa-calendar-xmark"></i> À reprogrammer
              </span>
            )}
            {lieuAPreciser(rdv) && (
              <span className="chip chip-st-attente">
                <i className="fa-solid fa-location-dot"></i> Lieu en attente du médecin
              </span>
            )}
            {categorie === "passes" && (
              <>
                <span className="chip chip-st-termine">
                  <i className="fa-solid fa-circle-check"></i> Terminé
                </span>
                {rdv.statut === "non_honore" && (
                  <span className="chip chip-st-annule">
                    <i className="fa-solid fa-triangle-exclamation"></i> Non honoré
                  </span>
                )}
              </>
            )}
            {categorie === "annules" && (
              <span className="chip chip-st-annule">
                <i className="fa-solid fa-ban"></i>
                {rdv.statut === "conteste" ? "Contesté" : "Annulé"}
              </span>
            )}
          </div>

          {rdv.statut === "a_reprogrammer" && (
            <ReprogrammationPanel
              rdv={rdv}
              role="patient"
              onChange={() => {
                fermerDetail();
                chargerRendezVous();
              }}
            />
          )}

          <div className="rdv-modal-details">
            <div className="rdv-modal-row">
              <i className="fa-solid fa-calendar-day"></i>
              <div>
                <span className="label">Date</span>
                <span className="value">{dateComplete}</span>
              </div>
            </div>
            <div className="rdv-modal-row">
              <i className="fa-solid fa-clock"></i>
              <div>
                <span className="label">Heure</span>
                <span className="value">{heure}</span>
              </div>
            </div>
            <div className="rdv-modal-row">
              <i className={`fa-solid ${lieuIcon}`}></i>
              <div>
                <span className="label">Lieu</span>
                <span className="value">{lieu}</span>
              </div>
            </div>
            {rdv.motif && (
              <div className="rdv-modal-row">
                <i className="fa-solid fa-comment-medical"></i>
                <div>
                  <span className="label">Motif</span>
                  <span className="value">{rdv.motif}</span>
                </div>
              </div>
            )}
          </div>

          {afficheCode && (
            <div className="note-box" style={{ display: "block" }}>
              <div className="fw-semibold mb-1">
                <i className="fa-solid fa-key me-2"></i>Votre code de consultation
              </div>
              <div
                aria-label={`Code de consultation ${rdv.code_unique}`}
                style={{
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                  fontSize: "1.75rem",
                  fontWeight: 700,
                  letterSpacing: "0.35em",
                  textAlign: "center",
                  padding: ".4rem 0",
                }}
              >
                {rdv.code_unique}
              </div>
              <div className="d-flex justify-content-center mb-2">
                <button
                  type="button"
                  className="btn btn-outline-primary btn-sm-aps"
                  onClick={() => copierCode(rdv)}
                >
                  <i
                    className={`fa-solid ${codeCopieRdvId === rdv.rdv_id ? "fa-check" : "fa-copy"}`}
                  ></i>{" "}
                  {codeCopieRdvId === rdv.rdv_id ? "Copié" : "Copier le code"}
                </button>
              </div>
              <div style={{ fontSize: ".85rem" }}>
                <i className="fa-solid fa-triangle-exclamation me-1"></i>
                Ne communiquez ce code au médecin qu&apos;à la <strong>fin</strong> de
                la consultation : il le saisira pour la clôturer.
              </div>
            </div>
          )}

          {fondsEnAttente && (
            <ContestationRdv rdv={rdv} onContestation={apresContestation} />
          )}

          <div className="rdv-modal-actions">
            {/* Page /medecin : on paie seulement après la confirmation du médecin. */}
            {rdv.statut === "cree" && rdv.phase_demande && rdv.phase_demande !== "paiement" && (
              <span className="text-faint" style={{ fontSize: 13 }}>
                <i className="fa-solid fa-hourglass-half me-1"></i>
                Le médecin doit d&apos;abord confirmer : le lien de paiement vous sera envoyé sur WhatsApp.
              </span>
            )}
            {rdv.statut === "cree" && (!rdv.phase_demande || rdv.phase_demande === "paiement") && (
              <>
                <button
                  className="btn btn-primary btn-sm-aps"
                  onClick={() => ouvrirChoixPaiement(rdv)}
                >
                  <i className="fa-solid fa-lock"></i> Payer
                </button>
              </>
            )}
            {categorie === "avenir" &&
              isTeleconsultation &&
              rdv.statut !== "a_reprogrammer" &&
              renderBoutonVisio(rdv)}
            {categorie === "avenir" &&
              !isTeleconsultation &&
              rdv.statut !== "a_reprogrammer" && (
              <button className="btn btn-outline-primary btn-sm-aps">
                <i className="fa-solid fa-location-dot"></i> Itinéraire
              </button>
            )}
            {categorie === "passes" && (
              <button className="btn btn-outline-primary btn-sm-aps">
                <i className="fa-solid fa-file-medical"></i> Compte rendu
              </button>
            )}
            {/* Facture : uniquement pour un RDV payé (À venir / Passés). */}
            {(categorie === "avenir" || categorie === "passes") &&
              rdv.statut !== "cree" && (
                <button
                  type="button"
                  className="btn btn-outline-primary btn-sm-aps"
                  onClick={() => ouvrirFacture(rdv)}
                >
                  <i className="fa-solid fa-file-invoice"></i> Facture
                </button>
              )}
            {categorie === "annules" && (
              <button className="btn btn-ghost btn-sm-aps">
                <i className="fa-solid fa-rotate"></i> Reprogrammer
              </button>
            )}
            {peutAnnuler && (
              <button
                className="btn btn-ghost btn-sm-aps"
                onClick={() => {
                  annuler(rdv.rdv_id);
                  fermerDetail();
                }}
                disabled={actionEnCours === rdv.rdv_id}
              >
                {actionEnCours === rdv.rdv_id ? (
                  <span className="spinner-border spinner-border-sm me-1"></span>
                ) : (
                  <i className="fa-solid fa-xmark"></i>
                )}
                Annuler le rendez-vous
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ─── Garde d'accès (session / rôle) ─────────────────────────
  // La restauration de session (voir AuthContext.jsx) est
  // asynchrone : tant qu'elle n'est pas résolue, on affiche un
  // simple état de chargement plutôt que de risquer un appel API
  // avec un access token pas encore posé en mémoire.
  if (status === "loading") {
    return (
      <div className="container-aps">
        <div className="text-center py-5">
          <div className="spinner-border text-primary" role="status">
            <span className="visually-hidden">Chargement…</span>
          </div>
          <p className="text-faint mt-2">Vérification de votre session…</p>
        </div>
      </div>
    );
  }

  if (status === "unauthenticated") {
    return (
      <div className="container-aps">
        <div className="aps-empty-state">
          <i className="fa-solid fa-lock"></i>
          <div>Vous devez être connecté pour accéder à cet espace.</div>
          {/* Adapter le chemin ci-dessous à la route de connexion réelle de l'app. */}
          <Link to="/connexion" className="btn btn-primary btn-sm-aps mt-3">
            Se connecter
          </Link>
        </div>
      </div>
    );
  }

  if (!estPatient) {
    return (
      <div className="container-aps">
        <div className="aps-empty-state">
          <i className="fa-solid fa-triangle-exclamation"></i>
          <div>Cet espace est réservé aux comptes patient.</div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="container-aps">
        <div className="portail-shell">
          <main className="portail-main">
            <header className="portail-head">
              <div>
                <span className="eyebrow">Espace patient</span>
                <h1>Mes rendez-vous</h1>
                <p>
                  Demandes, confirmations et historique de vos consultations
                  {user?.prenom ? `, ${user.prenom}` : ""}.
                </p>
              </div>
              <div className="d-flex gap-2 flex-wrap">
                <button
                  className="btn btn-outline-primary btn-sm-aps"
                  onClick={() => toast.info("Export en cours de préparation (démo).")}
                >
                  <i className="fa-solid fa-download"></i> Exporter
                </button>
                <Link
                  to="/portail/patient-demandes"
                  className="btn btn-outline-primary btn-sm-aps"
                >
                  <i className="fa-solid fa-bullhorn"></i> Demande rapide
                </Link>
                <Link
                  to="/medecin"
                  className="btn btn-primary btn-sm-aps"
                >
                  <i className="fa-solid fa-calendar-plus"></i> Prendre rendez-vous
                </Link>
              </div>
            </header>

            {/* Stats */}
            <div className="stat-row">
              {stats.map((stat) => (
                <div key={stat.label} className="stat-card">
                  <div className={`stat-icon i-${stat.tint}`}>
                    <i className={`fa-solid ${stat.icon}`}></i>
                  </div>
                  <div>
                    <div className="stat-value">{stat.value}</div>
                    <div className="stat-label">{stat.label}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Consultations terminées à noter (masqué s'il n'y en a aucune) */}
            <AvisAFaire />

            {/* Bandeau : RDV à reprogrammer (visible sans ouvrir le détail) */}
            {rdvParCategorie.avenir.some((r) => r.statut === "a_reprogrammer") && (
              <div className="alert alert-warning" role="status">
                <i className="fa-solid fa-triangle-exclamation me-2"></i>
                {rdvParCategorie.avenir.filter((r) => r.statut === "a_reprogrammer").length}{" "}
                rendez-vous à reprogrammer : ouvrez-le pour proposer ou accepter
                une date (délai de 48 h).
              </div>
            )}

            {/* Bandeau d'erreur */}
            {erreur && (
              <div className="alert alert-danger d-flex align-items-center" role="alert">
                <i className="fa-solid fa-circle-exclamation me-2"></i>
                <div className="flex-grow-1">{erreur}</div>
                <button
                  className="btn btn-sm btn-outline-danger"
                  onClick={chargerRendezVous}
                >
                  Réessayer
                </button>
              </div>
            )}

            {/* Onglets + listes */}
            <div className="info-card">
              <div className="aps-tabs">
                {tabs.map((tab) => (
                  <button
                    key={tab.key}
                    className={activeTab === tab.key ? "active" : ""}
                    onClick={() => setActiveTab(tab.key)}
                  >
                    {tab.label}{" "}
                    {tab.count != null && (
                      <span className="tab-count">{tab.count}</span>
                    )}
                  </button>
                ))}
              </div>

              <div>
                {chargement ? (
                  <div className="text-center py-5">
                    <div className="spinner-border text-primary" role="status">
                      <span className="visually-hidden">Chargement…</span>
                    </div>
                    <p className="text-faint mt-2">Chargement de vos rendez-vous…</p>
                  </div>
                ) : (
                  <>
                    {/* À VENIR */}
                    {activeTab === "avenir" && (
                      <div className="tab-panel active">
                        <div className="rdv-list">
                          {rdvParCategorie.avenir.length === 0 ? (
                            <div className="aps-empty-state">
                              <i className="fa-solid fa-calendar-check"></i>
                              <div>Aucun rendez-vous à venir.</div>
                              <Link to="/medecin" className="btn btn-primary btn-sm-aps mt-3">
                                Prendre rendez-vous
                              </Link>
                            </div>
                          ) : (
                            rdvParCategorie.avenir.map((rdv) => renderRdvItem(rdv, "avenir"))
                          )}
                        </div>
                      </div>
                    )}

                    {/* EN ATTENTE */}
                    {activeTab === "attente" && (
                      <div className="tab-panel active">
                        <p
                          className="text-faint mb-3"
                          style={{ fontSize: ".82rem" }}
                        >
                          <i className="fa-solid fa-circle-info"></i> Ces
                          rendez-vous attendent votre paiement : ils ne sont
                          confirmés qu'une fois réglés. Vous pouvez les annuler
                          à tout moment tant qu'ils ne sont pas payés.
                        </p>
                        <div className="rdv-list">
                          {rdvParCategorie.attente.length === 0 ? (
                            <div className="aps-empty-state">
                              <i className="fa-solid fa-inbox"></i>
                              <div>Aucun rendez-vous en attente de paiement.</div>
                            </div>
                          ) : (
                            rdvParCategorie.attente.map((rdv) =>
                              renderRdvItem(rdv, "attente")
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {/* PASSÉS */}
                    {activeTab === "passes" && (
                      <div className="tab-panel active">
                        <div className="rdv-list">
                          {rdvParCategorie.passes.length === 0 ? (
                            <div className="aps-empty-state">
                              <i className="fa-solid fa-clock-rotate-left"></i>
                              <div>Aucun rendez-vous passé.</div>
                            </div>
                          ) : (
                            rdvParCategorie.passes.map((rdv) =>
                              renderRdvItem(rdv, "passes")
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {/* ANNULÉS */}
                    {activeTab === "annules" && (
                      <div className="tab-panel active">
                        <div className="rdv-list">
                          {rdvParCategorie.annules.length === 0 ? (
                            <div className="aps-empty-state">
                              <i className="fa-solid fa-ban"></i>
                              <div>Aucun rendez-vous annulé.</div>
                            </div>
                          ) : (
                            rdvParCategorie.annules.map((rdv) =>
                              renderRdvItem(rdv, "annules")
                            )
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </main>
          <PatientPortailSidebar />
        </div>
      </div>


      {renderDetailModal()}

      {factureRdv && (
        <div className="rdv-modal-overlay" onClick={fermerFacture}>
          <div
            className="rdv-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Facture de la consultation"
            onClick={(e) => e.stopPropagation()}
          >
            <button className="rdv-modal-close" onClick={fermerFacture} aria-label="Fermer">
              <i className="fa-solid fa-xmark"></i>
            </button>
            <div className="mt-4">
              <FactureRdv rdvId={factureRdv.rdv_id} />
            </div>
          </div>
        </div>
      )}

      <MotifAnnulationModal
        open={rdvAAnnuler !== null}
        titre="Annuler ce rendez-vous ?"
        message="Ce rendez-vous sera annulé. Si vous l'avez déjà payé, le remboursement suit la politique d'annulation."
        avertissement={(() => {
          const cible = rendezVous.find((r) => r.rdv_id === rdvAAnnuler);
          return cible ? (
            <AvertissementAnnulation key={cible.rdv_id} rdv={cible} role="patient" />
          ) : null;
        })()}
        labelConfirmer="Annuler le RDV"
        motifs={MOTIFS_ANNULATION_PATIENT}
        enCours={actionEnCours !== null && actionEnCours === rdvAAnnuler}
        onClose={fermerAnnulation}
        onConfirm={confirmerAnnulation}
      />

      {choixRdv && (
        <ChoixMoyenPaiement
          rdvId={choixRdv.rdv_id}
          onFermer={() => setChoixRdv(null)}
          onChoisirMobileMoney={() => {
            setMomoRdv(choixRdv);
            setChoixRdv(null);
          }}
        />
      )}

      {momoRdv && (
        <PaiementMobileMoney
          rdvId={momoRdv.rdv_id}
          telephoneInitial={user?.telephone || ""}
          onFermer={() => {
            setMomoRdv(null);
            chargerRendezVous(); // le paiement a pu aboutir pendant que la modale était ouverte
          }}
        />
      )}

      {visioRdv && (
        <VisioModal
          rdv={visioRdv}
          patientNom={nomMedecin(visioRdv)}
          role="patient"
          onClose={() => {
            fermerVisio();
            chargerRendezVous(); // fin de consultation : statut et fonds ont pu changer
          }}
        />
      )}
    </>
  );
};

export default PatientRdv;