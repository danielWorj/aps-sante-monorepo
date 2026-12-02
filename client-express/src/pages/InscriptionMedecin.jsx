// src/pages/InscriptionMedecin.jsx
//
// Inscription médecin en 3 écrans courts (POST /medecins, route publique) :
//   1. Vous      prénom, nom, e-mail (pour l'e-mail d'activation), numéro
//                (+ code si la vérification est active), code PIN ;
//   2. Métier    spécialité, ville, n° d'Ordre (contrôlé au Tableau de
//                l'Ordre), prix de la consultation, vidéo oui/non ;
//   3. Pièces    photo de la CNI et de l'attestation de l'Ordre (photo de
//                profil facultative), conditions.
// Tout le reste (biographie, position, agenda, moyens de paiement) se
// complète depuis l'espace médecin, une fois le compte activé par l'équipe :
// tant que le dossier n'est pas vérifié, l'espace reste fermé.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ChampPhoto from '../components/ChampPhoto';
import ChampTelephone from '../components/ChampTelephone';
import { Alerte, Entete, Info, Progression } from '../components/ui';
import VerificationNumero from '../components/VerificationNumero';
import { useSession } from '../context/Session';
import { useConfigurationConnexion } from '../lib/configuration';
import { enregistrerDernierNumero } from '../lib/dernierNumero';
import { URL_SITE_COMPLET } from '../lib/liens';
import { NOM_MARQUE } from '../lib/marque';
import * as api from '../services/api';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function InscriptionMedecin() {
  const { listePays, pays, choisirPays } = useSession();
  const config = useConfigurationConnexion();
  const [etape, setEtape] = useState(1);
  const [f, setF] = useState({
    prenom: '', nom: '', email: '', telephone: '', pin: '',
    specialite_id: '', ville_id: '', numero_ordre: '', tarif: '', video: false,
  });
  const [preuve, setPreuve] = useState(null);
  const [pieces, setPieces] = useState({ cni: null, attestation: null, photo: null });
  const [cgu, setCgu] = useState(false);
  const [specialites, setSpecialites] = useState([]);
  const [villes, setVilles] = useState({ pays: null, liste: [] });
  const [ordre, setOrdre] = useState(null); // résultat du contrôle au Tableau de l'Ordre
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const [fini, setFini] = useState(false);

  const maj = (cle) => (e) => setF((x) => ({ ...x, [cle]: e.target.value }));
  const paysId = pays?.pays_id ?? '';

  useEffect(() => {
    let annule = false;
    api.listerSpecialites().then((l) => { if (!annule) setSpecialites([...l].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))); }).catch(() => {});
    return () => { annule = true; };
  }, []);

  useEffect(() => {
    if (!paysId) return undefined;
    let annule = false;
    api.listerVilles(paysId)
      .then((l) => { if (!annule) setVilles({ pays: paysId, liste: [...l].sort((a, b) => a.nom.localeCompare(b.nom, 'fr')) }); })
      .catch(() => { if (!annule) setVilles({ pays: paysId, liste: [] }); });
    return () => { annule = true; };
  }, [paysId]);
  const listeVilles = villes.pays === paysId ? villes.liste : [];

  // Contrôle au Tableau de l'Ordre : indicatif, il ne bloque jamais l'inscription.
  const controlerOrdre = async () => {
    const numero = f.numero_ordre.trim();
    if (!numero) return;
    try {
      setOrdre(await api.verifierOrdre(numero));
    } catch {
      setOrdre(null);
    }
  };

  const verificationRequise = Boolean(config?.verification_telephone);

  const valider = () => {
    if (etape === 1) {
      if (!f.prenom.trim() || !f.nom.trim()) return 'Indiquez votre prénom et votre nom.';
      if (!EMAIL.test(f.email.trim())) return 'Adresse e-mail invalide : elle sert à vous prévenir de l’activation.';
      if (!f.telephone.trim()) return 'Indiquez votre numéro : il sert à vous connecter.';
      if (verificationRequise && !preuve) return 'Vérifiez votre numéro avec le code reçu.';
      if (f.pin.length !== 6) return 'Le code PIN comporte 6 chiffres.';
    }
    if (etape === 2) {
      if (!f.specialite_id) return 'Choisissez votre spécialité.';
      if (!f.ville_id) return 'Choisissez votre ville.';
      if (!f.numero_ordre.trim()) return 'Indiquez votre numéro d’inscription à l’Ordre.';
      if (!(Number(f.tarif) >= 0) || f.tarif === '') return 'Indiquez le prix de la consultation.';
    }
    if (etape === 3) {
      if (!pieces.cni) return 'Ajoutez la photo de votre pièce d’identité.';
      if (!pieces.attestation) return 'Ajoutez la photo de votre attestation de l’Ordre.';
      if (!cgu) return 'Acceptez les conditions pour envoyer votre dossier.';
    }
    return null;
  };

  const suivant = async () => {
    const e = valider();
    setErreur(e);
    if (e) return;
    if (etape < 3) { setEtape(etape + 1); return; }
    setEnvoi(true);
    try {
      await api.creerMedecin({
        accepte_cgu: true,
        prenom: f.prenom.trim(), nom: f.nom.trim(), email: f.email.trim(),
        telephone: f.telephone.trim(), pin: f.pin, preuve_telephone: preuve || undefined,
        pays_id: paysId, pays_exercice_id: paysId, ville_exercice_id: f.ville_id,
        specialite_id: f.specialite_id, numero_ordre: f.numero_ordre.trim(),
        tarif_indicatif: Number(f.tarif), teleconsultation_activee: f.video,
      }, pieces);
      enregistrerDernierNumero(f.telephone, pays?.code_iso2 ?? null);
      setFini(true);
    } catch (err) {
      setErreur(err.message || 'L’envoi a échoué. Réessayez.');
      // Numéro ou e-mail déjà pris : on revient à l'écran concerné.
      if (err.status === 409 || /num[ée]ro|t[ée]l[ée]phone|e-?mail|pin/i.test(err.message || '')) setEtape(1);
    } finally {
      setEnvoi(false);
    }
  };

  if (fini) {
    return (
      <>
        <Entete />
        <main className="page pile-l centre" style={{ paddingTop: 24 }}>
          <div className="succes-icone"><i className="fa-solid fa-check" /></div>
          <h1>Dossier envoyé</h1>
          <p>L’équipe {NOM_MARQUE} vérifie vos pièces. Vous recevez un e-mail à <b>{f.email.trim()}</b> dès l’activation.</p>
          <div className="carte" style={{ textAlign: 'left' }}>
            <p><b>Ensuite, dans votre espace :</b></p>
            <p className="aide">1. Ouvrez votre agenda (vos jours et heures).<br />2. Ajoutez un moyen de paiement pour recevoir vos honoraires.<br />3. Complétez votre présentation.</p>
          </div>
          <p className="aide">Connexion : votre numéro et votre code PIN.</p>
          <Link to="/" className="btn btn-second">Accueil</Link>
        </main>
      </>
    );
  }

  return (
    <>
      <Entete retour />
      <main className="page pile-l" style={{ paddingTop: 8 }}>
        <Progression etape={etape} total={3} libelle={['Vous', 'Votre métier', 'Vos pièces'][etape - 1]} />
        <h1>Inscription médecin</h1>

        {etape === 1 && (
          <section className="pile">
            <div className="deux">
              <label className="champ"><span>Prénom</span><input value={f.prenom} onChange={maj('prenom')} autoComplete="given-name" /></label>
              <label className="champ"><span>Nom</span><input value={f.nom} onChange={maj('nom')} autoComplete="family-name" /></label>
            </div>
            <label className="champ"><span>E-mail</span>
              <input type="email" inputMode="email" value={f.email} onChange={maj('email')} autoComplete="email" />
            </label>
            <ChampTelephone
              valeur={f.telephone} onChange={(v) => { setF((x) => ({ ...x, telephone: v })); setPreuve(null); }}
              pays={pays} listePays={listePays} onPays={(id) => { choisirPays(id); setPreuve(null); setF((x) => ({ ...x, ville_id: '' })); }}
            />
            {verificationRequise && (
              <VerificationNumero telephone={f.telephone} pays_iso2={pays?.code_iso2 ?? null} objet="inscription"
                canaux={config?.canaux} preuve={preuve} onPreuve={setPreuve} />
            )}
            <label className="champ pin"><span>Choisissez un code PIN (6 chiffres)</span>
              <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6}
                value={f.pin} onChange={(e) => setF((x) => ({ ...x, pin: e.target.value.replace(/\D/g, '').slice(0, 6) }))} />
            </label>
          </section>
        )}

        {etape === 2 && (
          <section className="pile">
            <label className="champ"><span>Spécialité</span>
              <select value={f.specialite_id} onChange={maj('specialite_id')}>
                <option value="">Choisir…</option>
                {specialites.map((s) => <option key={s.specialite_id} value={s.specialite_id}>{s.nom}</option>)}
              </select>
            </label>
            <label className="champ"><span>Ville où vous consultez</span>
              <select value={f.ville_id} onChange={maj('ville_id')}>
                <option value="">Choisir…</option>
                {listeVilles.map((v) => <option key={v.ville_id} value={v.ville_id}>{v.nom}</option>)}
              </select>
            </label>
            <label className="champ"><span>N° d’inscription à l’Ordre</span>
              <input value={f.numero_ordre} onChange={(e) => { setOrdre(null); maj('numero_ordre')(e); }} onBlur={controlerOrdre} />
            </label>
            {ordre?.appartient_ordre && (
              <p className="dispo"><i className="fa-solid fa-circle-check" /> Trouvé au Tableau de l’Ordre{ordre.nom_complet ? ` : ${ordre.nom_complet}` : ''}</p>
            )}
            {ordre && !ordre.appartient_ordre && (
              <p className="aide">Numéro non trouvé au Tableau de l’Ordre : l’équipe vérifiera avec votre attestation.</p>
            )}
            <label className="champ"><span>Prix de la consultation (FCFA)</span>
              <input type="number" inputMode="numeric" min="0" step="500" value={f.tarif} onChange={maj('tarif')} />
            </label>
            <div className="pile">
              <strong>Consultations en vidéo ?</strong>
              <div className="deux">
                <button type="button" className={`puce ${f.video ? 'actif' : ''}`} onClick={() => setF((x) => ({ ...x, video: true }))}>Oui</button>
                <button type="button" className={`puce ${!f.video ? 'actif' : ''}`} onClick={() => setF((x) => ({ ...x, video: false }))}>Non</button>
              </div>
            </div>
          </section>
        )}

        {etape === 3 && (
          <section className="pile">
            <Info>Ces pièces sont vues uniquement par l’équipe qui valide votre compte.</Info>
            <ChampPhoto libelle="Pièce d’identité" aide="CNI ou passeport, recto lisible" fichier={pieces.cni}
              onChange={(v) => setPieces((p) => ({ ...p, cni: v }))} />
            <ChampPhoto libelle="Attestation de l’Ordre" fichier={pieces.attestation}
              onChange={(v) => setPieces((p) => ({ ...p, attestation: v }))} />
            <ChampPhoto libelle="Photo de profil" facultatif pdf={false} fichier={pieces.photo}
              onChange={(v) => setPieces((p) => ({ ...p, photo: v }))} />
            <label className="case">
              <input type="checkbox" checked={cgu} onChange={(e) => setCgu(e.target.checked)} />
              <span>
                J’accepte les <a href={`${URL_SITE_COMPLET}/cgu`} target="_blank" rel="noopener noreferrer">conditions</a> et
                la <a href={`${URL_SITE_COMPLET}/confidentialite`} target="_blank" rel="noopener noreferrer">confidentialité</a>.
              </span>
            </label>
          </section>
        )}

        <Alerte>{erreur}</Alerte>
        {etape > 1 && <button type="button" className="lien" onClick={() => { setErreur(null); setEtape(etape - 1); }}>Étape précédente</button>}
      </main>

      <div className="barre-bas">
        <div>
          <button type="button" className="btn" onClick={suivant} disabled={envoi}>
            {envoi ? <><i className="fa-solid fa-spinner fa-spin" /> Envoi du dossier…</> : etape < 3 ? 'Continuer' : 'Envoyer mon dossier'}
          </button>
        </div>
      </div>
    </>
  );
}
