// src/context/Session.jsx
//
// Session de l'utilisateur (version allégée de AuthContext du site complet).
// L'access token ne vit qu'en mémoire (lib/apiClient.js) ; le refresh token
// est un cookie httpOnly. Au chargement, on tente donc un refresh pour
// retrouver une session ouverte (sur ce site ou sur le site complet : même
// API, même cookie).
//
// Pays : détecté depuis le navigateur (fuseau, langue), puis celui du
// compte une fois connecté. Il sert à filtrer les médecins et à interpréter
// le numéro de téléphone saisi.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { setAccessToken, setUnauthorizedHandler } from '../lib/apiClient';
import { codePaysDuNavigateur } from '../lib/paysNavigateur';
import * as api from '../services/api';

const Contexte = createContext(null);
const CLE_PAYS = 'aps_express_pays';

const lirePays = () => { try { return localStorage.getItem(CLE_PAYS) || ''; } catch { return ''; } };
const ecrirePays = (v) => { try { localStorage.setItem(CLE_PAYS, v); } catch { /* stockage indisponible */ } };

export function SessionProvider({ children }) {
  const [utilisateur, setUtilisateur] = useState(null);
  const [statut, setStatut] = useState('chargement'); // chargement | connecte | anonyme
  const [listePays, setListePays] = useState([]);
  const [paysId, setPaysId] = useState(lirePays);

  useEffect(() => {
    let annule = false;
    (async () => {
      try {
        const { access_token } = await api.rafraichirToken();
        setAccessToken(access_token);
        const u = await api.profilCourant();
        if (!annule) { setUtilisateur(u); setStatut('connecte'); }
      } catch {
        setAccessToken(null);
        if (!annule) setStatut('anonyme');
      }
    })();
    return () => { annule = true; };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { setAccessToken(null); setUtilisateur(null); setStatut('anonyme'); });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Pays : liste, puis choix par défaut (mémorisé > compte > navigateur > premier).
  useEffect(() => {
    let annule = false;
    api.listerPays().then((l) => { if (!annule) setListePays(l); }).catch(() => {});
    return () => { annule = true; };
  }, []);

  // Pays retenu : choix mémorisé, sinon celui du compte, sinon celui du
  // navigateur, sinon le premier de la liste.
  const paysEffectif = useMemo(() => {
    if (!listePays.length) return '';
    const existe = (id) => id && listePays.some((p) => String(p.pays_id) === String(id));
    if (existe(paysId)) return String(paysId);
    if (existe(utilisateur?.pays_id)) return String(utilisateur.pays_id);
    const code = codePaysDuNavigateur(listePays.map((p) => p.code_iso2));
    return String((listePays.find((p) => p.code_iso2?.toUpperCase() === code) ?? listePays[0]).pays_id);
  }, [listePays, paysId, utilisateur?.pays_id]);

  const choisirPays = useCallback((id) => { setPaysId(String(id)); ecrirePays(String(id)); }, []);

  /** Adopte une session renvoyée par le serveur (inscription, connexion, nouvel appareil). */
  const ouvrir = useCallback((data) => {
    setAccessToken(data.access_token);
    setUtilisateur(data.utilisateur);
    setStatut('connecte');
  }, []);

  const fermer = useCallback(async () => {
    try { await api.deconnecter(); } catch { /* session déjà close */ }
    setAccessToken(null);
    setUtilisateur(null);
    setStatut('anonyme');
  }, []);

  const pays = useMemo(() => listePays.find((p) => String(p.pays_id) === paysEffectif) ?? null, [listePays, paysEffectif]);

  const valeur = useMemo(() => ({
    utilisateur, statut, connecte: statut === 'connecte',
    listePays, pays, paysId: paysEffectif, choisirPays, ouvrir, fermer,
  }), [utilisateur, statut, listePays, pays, paysEffectif, choisirPays, ouvrir, fermer]);

  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSession() {
  const ctx = useContext(Contexte);
  if (!ctx) throw new Error('useSession() hors de <SessionProvider>.');
  return ctx;
}
