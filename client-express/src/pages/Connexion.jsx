// src/pages/Connexion.jsx — connexion (ou création express) puis retour.
import { useNavigate } from 'react-router-dom';
import Identification from '../components/Identification';
import { Entete, Info } from '../components/ui';
import { useSession } from '../context/Session';

export default function Connexion() {
  const navigate = useNavigate();
  const { connecte, utilisateur } = useSession();
  return (
    <>
      <Entete retour />
      <main className="page pile" style={{ paddingTop: 20 }}>
        <h1>Se connecter</h1>
        {connecte
          ? <Info icone="fa-circle-check">Connecté : {utilisateur?.prenom} {utilisateur?.nom}</Info>
          : <Identification modeInitial="connexion" onConnecte={() => navigate(-1)} />}
      </main>
    </>
  );
}
