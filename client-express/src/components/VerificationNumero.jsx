// src/components/VerificationNumero.jsx
//
// Vérification du numéro par code (SMS / WhatsApp), quand le serveur l'a
// activée. Deux temps : « Recevoir le code », puis saisie. Canal
// « whatsapp_inverse » : la personne ENVOIE le code affiché par WhatsApp.
// La preuve obtenue est remontée par onPreuve().
import { useEffect, useState } from 'react';
import * as api from '../services/api';
import EnvoiWhatsapp from './EnvoiWhatsapp';

const LIBELLE = { sms: 'SMS', whatsapp: 'WhatsApp', whatsapp_inverse: 'WhatsApp' };

export default function VerificationNumero({ telephone, pays_iso2, objet, canaux = ['sms'], preuve, onPreuve }) {
  const liste = canaux?.length ? canaux : ['sms'];
  const [canal, setCanal] = useState(liste[0]);
  const [envoyePour, setEnvoyePour] = useState(null);
  const [code, setCode] = useState('');
  const [inverse, setInverse] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [attente, setAttente] = useState(0);
  const etape = envoyePour === `${pays_iso2}|${telephone}` ? 'code' : 'envoi';

  useEffect(() => {
    if (attente <= 0) return undefined;
    const t = setTimeout(() => setAttente((a) => a - 1), 1000);
    return () => clearTimeout(t);
  }, [attente]);

  if (preuve) return <p className="dispo"><i className="fa-solid fa-circle-check" /> Numéro vérifié</p>;

  const envoyer = async () => {
    setErreur(null);
    if (!telephone?.trim()) return setErreur('Saisissez d’abord votre numéro.');
    setEnvoi(true);
    try {
      const r = await api.envoyerCode({ telephone, pays_iso2, objet, canal });
      setInverse(canal === 'whatsapp_inverse' ? r : null);
      setCode('');
      setEnvoyePour(`${pays_iso2}|${telephone}`);
      setAttente(r.delai_renvoi_s ?? 60);
    } catch (err) {
      setErreur(err.message);
      if (err.data?.attente_s) setAttente(err.data.attente_s);
    } finally {
      setEnvoi(false);
    }
  };

  const verifier = async () => {
    setErreur(null);
    setEnvoi(true);
    try {
      onPreuve((await api.verifierCode({ telephone, pays_iso2, objet, code })).preuve);
    } catch (err) {
      setErreur(err.message);
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="carte pile">
      <strong><i className="fa-solid fa-shield-halved" /> Vérifions votre numéro</strong>
      {etape === 'envoi' && (
        <>
          {liste.length > 1 && (
            <div className="puces">
              {liste.map((c) => (
                <button key={c} type="button" className={`puce ${canal === c ? 'actif' : ''}`} onClick={() => setCanal(c)}>
                  {LIBELLE[c] ?? c}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="btn btn-second" onClick={envoyer} disabled={envoi || attente > 0}>
            {attente > 0 ? `Patientez ${attente} s` : canal === 'whatsapp_inverse' ? 'Confirmer par WhatsApp' : `Recevoir le code par ${LIBELLE[canal] ?? canal}`}
          </button>
        </>
      )}
      {etape === 'code' && inverse && (
        <EnvoiWhatsapp demande={inverse} onPreuve={onPreuve} onExpire={() => { setInverse(null); setEnvoyePour(null); }} />
      )}
      {etape === 'code' && !inverse && (
        <>
          <label className="champ pin">
            <span>Code reçu</span>
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </label>
          <button type="button" className="btn" onClick={verifier} disabled={envoi || code.length < 4}>Vérifier</button>
          <button type="button" className="lien" onClick={envoyer} disabled={envoi || attente > 0}>
            {attente > 0 ? `Renvoyer (${attente} s)` : 'Renvoyer le code'}
          </button>
        </>
      )}
      {erreur && <p className="aide" style={{ color: 'var(--rouge-fonce)' }}>{erreur}</p>}
    </div>
  );
}
