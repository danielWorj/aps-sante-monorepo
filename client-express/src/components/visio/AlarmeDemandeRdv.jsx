// components/visio/AlarmeDemandeRdv.jsx
//
// Alarme du MÉDECIN (maquette mobile/modifications-client-express.html,
// point 9) : quand une demande attend sa confirmation — RDV au cabinet payé
// à accepter, ou demande directe —, une carte se superpose à n'importe quelle
// page, avec sonnerie (Web Audio) et vibration.
//
//   - Source : GET /medecins/mon-espace/alarmes, relu toutes les 15 s quand
//     l'onglet est visible (60 s sinon) : le serveur ne renvoie que les
//     demandes à faire sonner MAINTENANT.
//   - La sonnerie dure 1 minute (compte à rebours + barre). Sans réponse,
//     ou « Plus tard », ou en allant confirmer : POST .../alarmes/ajourner
//     -> prochaine sonnerie dans 30 min, sur tous les appareils du médecin.
//     Et ainsi de suite, jour et nuit, jusqu'à sa réponse ou la fin du délai.
//   - Le navigateur bloque le son tant que la page n'a reçu aucun clic : le
//     premier clic n'importe où le débloque ; sinon la carte propose
//     « Activer le son des alertes » (qui demande aussi les notifications).
//   - Onglet en arrière-plan : titre qui clignote + notification système.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { ajournerMesAlarmes, listerMesAlarmes } from '../../services/alertesMedecinService';
import '../../assets/styles/alarme-medecin.css';
import { NOM_MARQUE } from '../../lib/marque';

const INTERVALLE_VISIBLE_MS = 15_000;
const INTERVALLE_CACHE_MS = 60_000;
const DUREE_SONNERIE_DEFAUT_S = 60;

/* ---------- Son : un seul contexte audio, débloqué au premier clic ---------- */
let contexteAudio = null;
function contexte() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!contexteAudio) {
    try { contexteAudio = new Ctx(); } catch { return null; }
  }
  return contexteAudio;
}
function debloquerSon() {
  const ctx = contexte();
  if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
}
const sonBloque = () => contexte()?.state === 'suspended';

/** Sonnerie « réveil » : trois bips montants toutes les 2 s, + vibration. */
function demarrerSonnerie() {
  const ctx = contexte();
  const bip = (debut, frequence) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = frequence;
    osc.connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0, debut);
    gain.gain.linearRampToValueAtTime(0.12, debut + 0.02);
    gain.gain.setValueAtTime(0.12, debut + 0.16);
    gain.gain.linearRampToValueAtTime(0, debut + 0.2);
    osc.start(debut);
    osc.stop(debut + 0.22);
  };
  const sonner = () => {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const t = ctx.currentTime + 0.05;
      bip(t, 660); bip(t + 0.28, 880); bip(t + 0.56, 1040);
    }
    if (navigator.vibrate) { try { navigator.vibrate([400, 150, 400, 150, 400]); } catch { /* refusé */ } }
  };
  sonner();
  const minuteur = setInterval(sonner, 2_000);
  return () => {
    clearInterval(minuteur);
    if (navigator.vibrate) { try { navigator.vibrate(0); } catch { /* refusé */ } }
  };
}

const cleAlarme = (a) => `${a.type}:${a.id}`;
const dateLisible = (iso) => new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(iso));
const heureLisible = (iso) => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const memeJour = (iso) => new Date(iso).toDateString() === new Date().toDateString();
const minuterie = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function AlarmeDemandeRdv() {
  const { user, status } = useAuth();
  const navigate = useNavigate();
  const estMedecin = status === 'authenticated' && user?.role === 'medecin';

  const [alarmes, setAlarmes] = useState([]);
  const [duree, setDuree] = useState(DUREE_SONNERIE_DEFAUT_S);
  // Compte à rebours de la sonnerie en cours (sig : alarmes qu'il concerne).
  const [rebours, setRebours] = useState({ sig: '', reste: DUREE_SONNERIE_DEFAUT_S, bloque: false });
  // Éléments déjà ajournés ici (le temps que le serveur le prenne en compte).
  const ajournes = useRef(new Set());

  // Premier clic sur la page : le son est débloqué pour la suite.
  useEffect(() => {
    if (!estMedecin) return undefined;
    const unClic = () => debloquerSon();
    window.addEventListener('pointerdown', unClic, { once: true });
    window.addEventListener('keydown', unClic, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unClic);
      window.removeEventListener('keydown', unClic);
    };
  }, [estMedecin]);

  const verifier = useCallback(async () => {
    try {
      const r = await listerMesAlarmes();
      const liste = (r?.alarmes || []).filter((a) => !ajournes.current.has(cleAlarme(a)));
      if (r?.duree_sonnerie_s) setDuree(r.duree_sonnerie_s);
      setAlarmes(liste);
    } catch {
      // Silencieux : les demandes restent dans la cloche et l'agenda.
    }
  }, []);

  useEffect(() => {
    if (!estMedecin) return undefined;
    let minuteur;
    const planifier = () => {
      minuteur = setTimeout(async () => {
        await verifier();
        planifier();
      }, document.hidden ? INTERVALLE_CACHE_MS : INTERVALLE_VISIBLE_MS);
    };
    const premiere = setTimeout(verifier, 0);
    planifier();
    const auRetour = () => { if (!document.hidden) verifier(); };
    document.addEventListener('visibilitychange', auRetour);
    return () => {
      clearTimeout(premiere);
      clearTimeout(minuteur);
      document.removeEventListener('visibilitychange', auRetour);
    };
  }, [estMedecin, verifier]);

  /** Coupe l'alarme ici et la reporte de 30 min pour tous les appareils. */
  const ajourner = useCallback((liste) => {
    liste.forEach((a) => ajournes.current.add(cleAlarme(a)));
    setAlarmes([]);
    ajournerMesAlarmes(liste)
      .catch(() => { /* hors ligne : elle resonnera à la prochaine relecture */ })
      .finally(() => setTimeout(() => liste.forEach((a) => ajournes.current.delete(cleAlarme(a))), INTERVALLE_VISIBLE_MS * 2));
  }, []);

  // Déconnexion : plus de sonnerie, même avec des alarmes encore en mémoire.
  const signature = estMedecin ? alarmes.map(cleAlarme).join('|') : '';

  // Sonnerie, compte à rebours, titre clignotant, notification système.
  useEffect(() => {
    if (!signature) return undefined;
    const liste = alarmes;
    const arreter = demarrerSonnerie();
    const titreInitial = document.title;
    let bascule = false;
    const debut = Date.now();
    const lire = () => {
      const r = Math.max(0, duree - Math.floor((Date.now() - debut) / 1000));
      setRebours({ sig: signature, reste: r, bloque: sonBloque() });
      return r;
    };
    const premier = setTimeout(lire, 0);
    const tic = setInterval(() => {
      const r = lire();
      bascule = !bascule;
      document.title = bascule ? `🔔 (${liste.length}) Nouvelle demande de RDV` : titreInitial;
      if (r <= 0) ajourner(liste);
    }, 1_000);
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(`${NOM_MARQUE} · Nouvelle demande de rendez-vous`, {
          body: `${liste[0].patient} attend votre confirmation.`, tag: 'alarme-rdv', requireInteraction: true,
        });
        n.onclick = () => { window.focus(); n.close(); };
      } catch { /* notifications indisponibles */ }
    }
    return () => {
      arreter();
      clearTimeout(premier);
      clearInterval(tic);
      document.title = titreInitial;
    };
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!estMedecin || !alarmes.length) return null;

  const { reste, bloque } = rebours.sig === signature ? rebours : { reste: duree, bloque: false };

  const a = alarmes[0];
  const autres = alarmes.length - 1;
  const directe = a.type === 'demande_directe';
  const activerSon = () => {
    debloquerSon();
    setRebours((r) => ({ ...r, bloque: false }));
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  };
  const confirmer = () => {
    ajourner(alarmes);
    navigate(a.lien);
  };

  return (
    <div className="am-fond" role="presentation">
      <div className="am-carte" role="alertdialog" aria-modal="true" aria-labelledby="am-titre" aria-describedby="am-sous">
        <div className="am-cloche" aria-hidden="true"><i className="fa-solid fa-bell" /></div>
        <h2 id="am-titre">{directe ? 'Nouvelle demande directe' : 'Nouvelle demande de rendez-vous'}</h2>
        <p className="am-sous" id="am-sous">{directe ? 'Un patient attend votre réponse' : 'Un patient attend votre confirmation'}</p>

        <div className="am-details">
          <div className="am-ligne"><i className="fa-solid fa-user" /><span><b>{a.patient}</b><small>Patient</small></span></div>
          <div className="am-ligne"><i className="fa-solid fa-calendar" /><span><b>{dateLisible(a.date)}</b><small>{a.type_rdv === 'teleconsultation' ? 'Téléconsultation' : 'Au cabinet'}</small></span></div>
          <div className="am-ligne">
            <i className="fa-solid fa-hourglass-half" />
            <span>
              <b>À confirmer avant {memeJour(a.echeance) ? heureLisible(a.echeance) : dateLisible(a.echeance)}</b>
              <small>{directe ? 'Sinon la demande expire' : "Avant l'heure du rendez-vous"}</small>
            </span>
          </div>
        </div>
        {autres > 0 && <p className="am-autres">+ {autres} autre{autres > 1 ? 's' : ''} demande{autres > 1 ? 's' : ''} en attente</p>}

        <div className="am-minut" aria-live="off">
          <div className="am-minut-l"><span><i className="fa-solid fa-volume-high" />Sonnerie en cours</span><b>{minuterie(reste)}</b></div>
          <div className="am-minut-barre"><i style={{ width: `${(reste / duree) * 100}%` }} /></div>
          <p><i className="fa-solid fa-rotate-right" />Sans réponse, l&apos;alarme se relancera dans 30 min.</p>
        </div>

        {bloque && (
          <button type="button" className="am-son" onClick={activerSon}>
            <i className="fa-solid fa-volume-xmark" /> Activer le son des alertes
          </button>
        )}
        <button type="button" className="am-btn" onClick={confirmer}>
          <i className="fa-solid fa-check" /> {directe ? 'Répondre à la demande' : 'Confirmer le rendez-vous'}
        </button>
        <button type="button" className="am-lien" onClick={() => ajourner(alarmes)}>Plus tard (rappel dans 30 min)</button>
      </div>
    </div>
  );
}
