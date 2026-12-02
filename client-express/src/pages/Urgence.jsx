// src/pages/Urgence.jsx
//
// Urgence : d'abord les numéros à appeler (un toucher = appel), puis les
// médecins disponibles le plus tôt, réservables directement.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chargement, Entete } from '../components/ui';
import { useSession } from '../context/Session';
import * as api from '../services/api';
import { CarteMedecin } from './Medecins';

const DANS_LES_24H = 24 * 60 * 60 * 1000;

export default function Urgence() {
  const { paysId, pays } = useSession();
  const [numeros, setNumeros] = useState(null);
  const [medecins, setMedecins] = useState(null);

  useEffect(() => {
    if (!paysId) return undefined;
    let annule = false;
    api.listerUrgences(paysId).then((l) => { if (!annule) setNumeros(l); }).catch(() => { if (!annule) setNumeros([]); });
    api.listerMedecins({ pays_exercice_id: paysId })
      .then((l) => {
        if (annule) return;
        const limite = Date.now() + DANS_LES_24H;
        setMedecins(l.filter((m) => m.prochain_creneau && Date.parse(m.prochain_creneau.debut) <= limite).slice(0, 5));
      })
      .catch(() => { if (!annule) setMedecins([]); });
    return () => { annule = true; };
  }, [paysId]);

  return (
    <>
      <Entete retour />
      <main className="page pile-l" style={{ paddingTop: 16 }}>
        <section className="carte carte-urgence pile">
          <h1 style={{ color: 'var(--rouge-fonce)' }}><i className="fa-solid fa-phone" /> Appeler les secours</h1>
          {numeros === null && <Chargement />}
          {numeros?.length === 0 && <p>Aucun numéro enregistré{pays ? ` pour ${pays.nom}` : ''}.</p>}
          {numeros?.map((u) => (
            <a key={u.urgence_id} href={`tel:${u.telephone}`} className="numero-urgence carte">
              <span><strong>{u.libelle}</strong>{u.type_urgence?.libelle ? <><br /><span className="aide">{u.type_urgence.libelle}</span></> : null}</span>
              <b>{u.telephone}</b>
            </a>
          ))}
        </section>

        <section className="pile">
          <h2>Voir un médecin vite</h2>
          {medecins === null && <Chargement texte="Recherche des médecins disponibles…" />}
          {medecins?.length === 0 && <p className="aide">Aucun médecin libre dans les 24 h.</p>}
          {medecins?.map((m) => <CarteMedecin key={m.medecin_id} medecin={m} />)}
          <Link to="/medecins" className="btn btn-second">Tous les médecins</Link>
        </section>
      </main>
    </>
  );
}
