// src/context/AlertesUrgencesContext.jsx
//
// Consultations urgentes : sonnerie du back-office.
//   - sonde GET /consultations-urgentes/admin/compteurs toutes les 15 s (et au
//     retour sur l'onglet) ;
//   - tant qu'il reste des urgences « nouvelle » (personne ne les a prises en
//     charge), une sonnerie douce (deux notes, Web Audio) retentit toutes les
//     4 s, sur toutes les pages du back-office ;
//   - « Son activé / coupé » est mémorisé sur ce navigateur.
// Le navigateur n'autorise le son qu'après un premier geste de l'utilisateur
// (clic, touche) : le contexte audio est débloqué à ce moment-là.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { compteursUrgences } from '../services/consultationUrgenteService';

const INTERVALLE_SONDAGE_MS = 15_000;
const INTERVALLE_SONNERIE_MS = 4_000;
const CLE_SON = 'aps.consultations-urgentes.son';

const AlertesUrgencesContext = createContext(null);

const lireSon = () => {
  try {
    return localStorage.getItem(CLE_SON) !== 'coupe';
  } catch {
    return true;
  }
};

export function AlertesUrgencesProvider({ children }) {
  const [compteurs, setCompteurs] = useState(null);
  const [sonActif, setSonActif] = useState(lireSon);
  const audio = useRef(null);

  const rafraichir = useCallback(async () => {
    try {
      setCompteurs(await compteursUrgences());
    } catch {
      // Silencieux : nouvel essai au prochain tour (réseau, session expirée).
    }
  }, []);

  // Sondage régulier, plus un passage immédiat au retour sur l'onglet.
  useEffect(() => {
    let actif = true;
    const tour = async () => {
      try {
        const c = await compteursUrgences();
        if (actif) setCompteurs(c);
      } catch {
        // Silencieux.
      }
    };
    tour();
    const t = setInterval(tour, INTERVALLE_SONDAGE_MS);
    const auRetour = () => { if (!document.hidden) tour(); };
    document.addEventListener('visibilitychange', auRetour);
    return () => {
      actif = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', auRetour);
    };
  }, []);

  // Déblocage du son au premier geste de l'utilisateur.
  useEffect(() => {
    const debloquer = () => {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audio.current = audio.current || new Ctx();
        if (audio.current.state === 'suspended') audio.current.resume();
      } catch {
        // Pas de son sur ce navigateur.
      }
    };
    window.addEventListener('pointerdown', debloquer);
    window.addEventListener('keydown', debloquer);
    return () => {
      window.removeEventListener('pointerdown', debloquer);
      window.removeEventListener('keydown', debloquer);
    };
  }, []);

  const sonner = useCallback(() => {
    const ctx = audio.current;
    if (!ctx || ctx.state !== 'running') return;
    try {
      [0, 0.22].forEach((decalage, k) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = k ? 660 : 880;
        const t0 = ctx.currentTime + decalage;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.15, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
        o.connect(g).connect(ctx.destination);
        o.start(t0);
        o.stop(t0 + 0.22);
      });
    } catch {
      // Silencieux.
    }
  }, []);

  const nouvelles = compteurs?.nouvelles ?? 0;
  useEffect(() => {
    if (!nouvelles || !sonActif) return undefined;
    sonner();
    const t = setInterval(sonner, INTERVALLE_SONNERIE_MS);
    return () => clearInterval(t);
  }, [nouvelles, sonActif, sonner]);

  const basculerSon = useCallback(() => {
    setSonActif((actif) => {
      const suivant = !actif;
      try {
        localStorage.setItem(CLE_SON, suivant ? 'actif' : 'coupe');
      } catch {
        // Préférence non mémorisée : sans effet sur la session en cours.
      }
      return suivant;
    });
  }, []);

  const valeur = useMemo(
    () => ({ compteurs, nouvelles, sonActif, basculerSon, rafraichir }),
    [compteurs, nouvelles, sonActif, basculerSon, rafraichir]
  );
  return <AlertesUrgencesContext.Provider value={valeur}>{children}</AlertesUrgencesContext.Provider>;
}

/** Compteurs et sonnerie des consultations urgentes (hors fournisseur : valeurs neutres). */
export function useAlertesUrgences() {
  return (
    useContext(AlertesUrgencesContext) ?? {
      compteurs: null,
      nouvelles: 0,
      sonActif: false,
      basculerSon: () => {},
      rafraichir: async () => {},
    }
  );
}
