import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import ApsSelect from '../components/ui/ApsSelect';
import heroImg from '../assets/img/med7.jpg';
import mobileApp from '../assets/img/mobileapp.png';
import { useTelechargementApk } from '../hooks/useTelechargementApk';
import ApkPreteModal from '../components/apk/ApkPreteModal';
import BadgesStores from '../components/apk/BadgesStores';
import { listerMedecins, listerSpecialites } from '../services/medecinService';
import { listerServicesAssurance } from '../services/assuranceService';
import { listerAvisRecents } from '../services/reputationMedecinService';
import { listerVilles } from '../services/geoService';
import { Etoiles } from '../components/avis/Etoiles';
import '../assets/styles/home-2026.css';
import { usePays } from '../context/PaysContext';
import ChoixPays from '../components/geoloc/ChoixPays';
import { NOM_MARQUE } from '../lib/marque';

// Accueil public (application simplifiée) : accroche avec recherche,
// services, médecins, assurances, application, avis, bandeau pro.
// Aucune mention d'argent ni de paiement sur cette page.

const NB_MEDECINS_ACCUEIL = 4;
const NB_ASSURANCES_ACCUEIL = 4;
const NB_AVIS_ACCUEIL = 4;

const LIBELLE_ACTEUR = { compagnie: 'Compagnie d’assurance', courtier: 'Courtier', agent_general: 'Agent général' };

const SERVICES = [
  {
    to: '/medecin', icone: 'fa-stethoscope', ton: '', vert: true,
    titre: 'Consultation au cabinet',
    texte: 'Choisissez un créneau parmi les disponibilités du médecin, confirmées en temps réel.',
    action: 'Prendre RDV',
  },
  {
    to: '/medecin', icone: 'fa-video', ton: 'is-sky',
    titre: 'Téléconsultation',
    texte: 'Consultez en vidéo depuis chez vous, ordonnance envoyée dans votre espace.',
    action: 'Consulter en vidéo',
  },
  {
    to: '/demande-rapide', icone: 'fa-bullhorn', ton: 'is-violet',
    titre: 'Demande express',
    texte: 'Fixez le jour et l’heure, les médecins disponibles vous répondent.',
    action: 'Publier une demande',
  },
  {
    to: '/pharmacie', icone: 'fa-prescription-bottle-medical', ton: '',
    titre: 'Pharmacies de garde',
    texte: 'Les pharmacies ouvertes autour de vous, avec appel direct et itinéraire.',
    action: 'Voir les gardes',
  },
  {
    to: '/structure-sante', icone: 'fa-hospital', ton: 'is-amber',
    titre: 'Structures de santé',
    texte: 'Hôpitaux, cliniques et laboratoires, avec leurs services et leurs médecins.',
    action: 'Explorer',
  },
  {
    to: '/assurance', icone: 'fa-shield-heart', ton: 'is-coral',
    titre: 'Assurances santé',
    texte: 'Comparez les offres des assureurs partenaires, un conseiller vous recontacte.',
    action: 'Comparer',
  },
];

const GARANTIES = [
  { to: '/medecin', icone: 'fa-user-check', titre: 'Vérifiés à l’Ordre', texte: 'Chaque médecin est contrôlé' },
  { to: '/medecin', icone: 'fa-video', titre: 'Téléconsultation', texte: 'Consultez en vidéo depuis chez vous' },
  { to: '/creer-patient', icone: 'fa-bell', titre: 'Rappels', texte: 'Avant chaque rendez-vous' },
  { to: '/urgences', icone: 'fa-earth-africa', titre: 'Plusieurs pays', texte: 'Numéros d’urgence locaux' },
];

function nomMedecin(m) {
  return `Dr ${m.utilisateur?.prenom || ''} ${m.utilisateur?.nom || ''}`.trim();
}

function formaterNote(n) {
  return Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/* Carte annuaire : photo pleine, bloc d'informations posé dessus. */
function CarteMedecin({ m }) {
  const lieu = [m.specialite?.nom, m.ville_exercice?.nom].filter(Boolean).join(' · ');
  return (
    <Link to={`/profil/${m.medecin_id}`} className="aps-dc">
      {m.photo_url
        ? <img src={m.photo_url} alt="" loading="lazy" />
        : <div className="aps-dc-ph is-profil" aria-hidden="true"><i className="fa-solid fa-user" /></div>}
      <div className="aps-dc-top">
        {m.teleconsultation_activee ? (
          <span className="aps-pill is-white"><i className="fa-solid fa-video" style={{ color: 'var(--info)' }} /> Vidéo</span>
        ) : (
          <span className="aps-pill is-white"><span className="d" /> Au cabinet</span>
        )}
      </div>
      <div className="aps-dc-info">
        <div className="aps-dc-nm">
          {nomMedecin(m)}
          {m.statut_verification === 'publie' && <i className="fa-solid fa-circle-check verif" title="Vérifié" />}
        </div>
        <div className="aps-dc-sp">{lieu || 'Spécialité non renseignée'}</div>
        <div className="aps-dc-ft">
          {m.nombre_avis > 0 ? (
            <span className="aps-stars">
              <i className="fa-solid fa-star" /> {formaterNote(m.note_moyenne)}
              <span className="aps-t-xs">({m.nombre_avis})</span>
            </span>
          ) : (
            <span className="aps-t-xs">Nouveau</span>
          )}
          <span className="aps-dc-go"><i className="fa-solid fa-arrow-right" /></span>
        </div>
      </div>
    </Link>
  );
}

/* Carte assurance : photo/logo, type, nom et ville. */
function CarteAssurance({ a }) {
  const lieu = [a.ville?.nom, a.pays?.nom].filter(Boolean).join(', ');
  return (
    <Link to={`/assurances/${a.service_assurance_id}`} className="aps-dc is-wide">
      {a.image_url
        ? <img src={a.image_url} alt="" loading="lazy" />
        : <div className="aps-dc-ph" aria-hidden="true"><i className="fa-solid fa-building-shield" /></div>}
      <div className="aps-dc-top">
        <span className="aps-pill is-white">{LIBELLE_ACTEUR[a.type_acteur] || 'Assurance'}</span>
      </div>
      <div className="aps-dc-info">
        <div className="d-flex align-items-center gap-2">
          <div className="flex-grow-1" style={{ minWidth: 0 }}>
            <div className="aps-dc-nm text-truncate">{a.nom}</div>
            <div className="aps-dc-sp text-truncate">{lieu || 'Santé et prévoyance'}</div>
          </div>
          <span className="aps-dc-go"><i className="fa-solid fa-arrow-right" /></span>
        </div>
      </div>
    </Link>
  );
}

/* Avis court : note, commentaire, auteur, médecin consulté. Toute la carte
   mène à la fiche du médecin. */
function AvisCourt({ a }) {
  const m = a.medecin;
  const contenu = (
    <>
      <Etoiles valeur={a.note} taille="sm" />
      <p className="home26-avis-txt">« {a.commentaire} »</p>
      <div className="home26-avis-pied">
        <b>{a.auteur}</b>
        {a.patient_verifie && <span className="aps-t-xs"> · patient vérifié</span>}
        {m && (
          <span className="home26-avis-med">
            Dr {m.utilisateur?.prenom} {m.utilisateur?.nom}{m.specialite?.nom ? ` · ${m.specialite.nom}` : ''}
          </span>
        )}
      </div>
    </>
  );
  return m
    ? <Link to={`/profil/${m.medecin_id}`} className="home26-avis">{contenu}</Link>
    : <article className="home26-avis">{contenu}</article>;
}

export default function Home() {
  const navigate = useNavigate();
  const { hash } = useLocation();

  // Liens « /home#application » (pied de page) : React Router ne fait pas
  // défiler jusqu'à l'ancre, on s'en charge.
  useEffect(() => {
    if (!hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);

  // Recherche du bloc d'accroche : renvoie vers l'annuaire pré-filtré
  // (Medecin.jsx lit specialite_id et recherche dans l'URL).
  const [specialites, setSpecialites] = useState([]);
  const [specialiteId, setSpecialiteId] = useState('');
  const [recherche, setRecherche] = useState('');
  const [medecins, setMedecins] = useState([]);
  // Pays de l'utilisateur (détecté ou choisi) et ses villes.
  const { paysId, villes: villesPays } = usePays();
  const [villeId, setVilleId] = useState('');

  useEffect(() => { setVilleId(''); }, [paysId]);

  // Spécialités avec leur nombre de médecins dans le pays, la plus fournie
  // d'abord (tri fait par le serveur).
  useEffect(() => {
    let annule = false;
    listerSpecialites(undefined, { avecNombreMedecins: true, paysId })
      .then((s) => { if (!annule) setSpecialites(s || []); })
      .catch(() => {});
    return () => { annule = true; };
  }, [paysId]);

  // Villes du pays avec leur nombre de médecins (de la spécialité choisie,
  // s'il y en a une), la plus fournie d'abord. Repli : villes sans compteur.
  // Réponse rangée avec sa clé (pays + spécialité) : une réponse d'une
  // autre combinaison n'est jamais affichée.
  const cleVilles = paysId ? `${paysId}|${specialiteId}` : null;
  const [reponseVilles, setReponseVilles] = useState({ cle: null, villes: null });
  useEffect(() => {
    if (!cleVilles) return undefined;
    let annule = false;
    listerVilles(paysId, { avecNombreMedecins: true, specialiteId: specialiteId || undefined })
      .then((d) => { if (!annule) setReponseVilles({ cle: cleVilles, villes: d.villes || [] }); })
      .catch(() => { if (!annule) setReponseVilles({ cle: cleVilles, villes: null }); });
    return () => { annule = true; };
  }, [cleVilles, paysId, specialiteId]);
  const villesComptees = reponseVilles.cle === cleVilles ? reponseVilles.villes : null;
  const villes = villesComptees ?? villesPays;
  const totalVilles = useMemo(
    () => (villesComptees || []).reduce((n, v) => n + (Number(v.nombre_medecins) || 0), 0),
    [villesComptees],
  );
  const totalSpecialites = useMemo(
    () => specialites.reduce((n, s) => n + (Number(s.nombre_medecins) || 0), 0),
    [specialites],
  );

  // Aperçu de l'annuaire : médecins du pays de l'utilisateur (tous les pays
  // s'il n'y en a encore aucun), mieux notés d'abord (note, puis nombre
  // d'avis), fiches publiées en départage.
  useEffect(() => {
    let annule = false;
    const trier = (liste) => [...(liste || [])].sort((a, b) =>
      (Number(b.note_moyenne) || 0) - (Number(a.note_moyenne) || 0)
      || (Number(b.nombre_avis) || 0) - (Number(a.nombre_avis) || 0)
      || (b.statut_verification === 'publie') - (a.statut_verification === 'publie'));
    (async () => {
      try {
        let liste = await listerMedecins(paysId ? { pays_exercice_id: paysId } : {});
        if (paysId && !liste?.length) liste = await listerMedecins({});
        if (!annule) setMedecins(trier(liste).slice(0, NB_MEDECINS_ACCUEIL));
      } catch {
        // Aperçu facultatif.
      }
    })();
    return () => { annule = true; };
  }, [paysId]);

  // Assurances du pays (toutes si aucune), et derniers avis publiés.
  const [assurances, setAssurances] = useState([]);
  const [avis, setAvis] = useState([]);
  useEffect(() => {
    let annule = false;
    (async () => {
      try {
        const filtres = { statut_verification: 'publie' };
        let liste = (await listerServicesAssurance(paysId ? { ...filtres, pays_id: paysId } : filtres)).services_assurance || [];
        if (paysId && !liste.length) liste = (await listerServicesAssurance(filtres)).services_assurance || [];
        if (!annule) setAssurances(liste.slice(0, NB_ASSURANCES_ACCUEIL));
      } catch {
        // Aperçu facultatif.
      }
    })();
    return () => { annule = true; };
  }, [paysId]);
  useEffect(() => {
    let annule = false;
    listerAvisRecents({ par_page: NB_AVIS_ACCUEIL })
      .then((d) => { if (!annule) setAvis(d.avis || []); })
      .catch(() => {});
    return () => { annule = true; };
  }, []);

  function rechercher(e, idSpecialite = specialiteId) {
    e?.preventDefault();
    const params = new URLSearchParams();
    if (idSpecialite) params.set('specialite_id', idSpecialite);
    if (paysId) params.set('pays_exercice_id', paysId);
    if (paysId && villeId) params.set('ville_exercice_id', villeId);
    if (recherche.trim()) params.set('recherche', recherche.trim());
    const qs = params.toString();
    navigate(`/medecin${qs ? `?${qs}` : ''}`);
  }

  // Téléchargement de l'APK active (même logique que le pied de page).
  const apk = useTelechargementApk();

  return (
    <div className="home26">
      {/* ============================ ACCROCHE ============================ */}
      <section className="home26-hero-wrap">
        <div className="container-aps">
          <div className="home26-hero">
            <div className="home26-hero-txt">
              <h1 className="aps-h1">
                Trouvez un médecin<br />et prenez rendez-vous.
              </h1>
              <p className="aps-t-s home26-lead">
                Médecins vérifiés à l&apos;Ordre, pharmacies, hôpitaux et laboratoires près de chez vous.
              </p>

              <form className="aps-sbar home26-sbar" onSubmit={rechercher}>
                <div className="aps-sbar-f">
                  <i className="fa-solid fa-stethoscope" />
                  <div>
                    <label htmlFor="h-specialite">Spécialité</label>
                    <ApsSelect variante="nu" id="h-specialite" value={specialiteId} onChange={(e) => setSpecialiteId(e.target.value)}>
                      <option value="" data-nb={totalSpecialites}>Toutes les spécialités</option>
                      {specialites.map((s) => (
                        <option key={s.specialite_id} value={s.specialite_id} data-nb={s.nombre_medecins}>{s.nom}</option>
                      ))}
                    </ApsSelect>
                  </div>
                </div>
                {villes.length > 0 && (
                  <div className="aps-sbar-f">
                    <i className="fa-solid fa-location-dot" />
                    <div>
                      <label htmlFor="h-ville">Ville</label>
                      <ApsSelect variante="nu" id="h-ville" value={villeId} onChange={(e) => setVilleId(e.target.value)}>
                        <option value="" data-nb={villesComptees ? totalVilles : undefined}>Toutes les villes</option>
                        {villes.map((v) => (
                          <option key={v.ville_id} value={v.ville_id} data-nb={v.nombre_medecins}>{v.nom}</option>
                        ))}
                      </ApsSelect>
                    </div>
                  </div>
                )}
                <div className="aps-sbar-f">
                  <i className="fa-solid fa-user-doctor" />
                  <div>
                    <label htmlFor="h-nom">Médecin</label>
                    <input
                      id="h-nom"
                      type="text"
                      placeholder="Nom ou prénom"
                      value={recherche}
                      onChange={(e) => setRecherche(e.target.value)}
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary btn-lg-aps">
                  <i className="fa-solid fa-magnifying-glass" /> Rechercher
                </button>
              </form>

              <ChoixPays id="h-pays" className="home26-pays" />

              {specialites.length > 0 && (
                <div className="home26-populaires">
                  <span className="aps-t-xs">Populaire :</span>
                  {specialites.slice(0, 4).map((s) => (
                    <button
                      type="button"
                      key={s.specialite_id}
                      className="aps-chip is-sm"
                      onClick={(e) => rechercher(e, s.specialite_id)}
                    >
                      {s.nom}
                    </button>
                  ))}
                </div>
              )}

              <div className="home26-urgence">
                <Link to="/urgences" className="home26-urgence-lnk">
                  <i className="fa-solid fa-truck-medical" /> Une urgence ? Voir les numéros de votre pays
                </Link>
              </div>
            </div>

            <div className="home26-hero-visuel" aria-hidden="true">
              <div className="home26-hero-photo" style={{ backgroundImage: `url(${heroImg})` }} />
            </div>
          </div>

          {/* Garanties */}
          <div className="home26-garanties">
            {GARANTIES.map((g) => (
              <Link key={g.titre} to={g.to} className="home26-garantie">
                <span className="aps-ic"><i className={`fa-solid ${g.icone}`} /></span>
                <div className="flex-grow-1">
                  <b>{g.titre}</b>
                  <div className="aps-t-xs">{g.texte}</div>
                </div>
                <i className="fa-solid fa-arrow-right home26-garantie-go" aria-hidden="true" />
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ============================ SERVICES ============================ */}
      <section className="home26-sec">
        <div className="container-aps">
          <div className="aps-sec-head">
            <div>
              <h2 className="aps-h2 mt-2">Tout votre parcours de soins,<br />au même endroit.</h2>
            </div>
            <p className="aps-t-s">De la recherche d&apos;un médecin à la mise en relation avec votre assurance, sans paperasse.</p>
          </div>
          <div className="aps-grid-3">
            {SERVICES.map((s) => (
              <Link key={s.titre} to={s.to} className={`aps-card home26-service ${s.vert ? 'is-green' : ''}`}>
                <span className={`aps-ic ${s.vert ? 'is-white' : s.ton}`}><i className={`fa-solid ${s.icone}`} /></span>
                <h3 className="aps-h4 mt-3">{s.titre}</h3>
                <p className="aps-t-s home26-service-txt">{s.texte}</p>
                <span className="aps-lnk" style={s.vert ? { color: '#fff' } : undefined}>
                  {s.action} <i className="fa-solid fa-arrow-right" />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ============================ MÉDECINS ============================ */}
      <section className="home26-sec">
        <div className="container-aps">
          <div className="aps-sec-head">
            <div>
              <h2 className="aps-h2">Des médecins vérifiés, près de chez vous</h2>
              <p className="aps-t-s mt-2 mb-0" style={{ maxWidth: 620 }}>
                Généralistes et spécialistes inscrits à l&apos;Ordre, au cabinet ou en vidéo.
                Chaque fiche présente le parcours du médecin, ses jours de consultation et les avis
                de ses patients : vous choisissez en connaissance de cause.
              </p>
            </div>
            <Link to="/medecin" className="aps-lnk">Tous les médecins <i className="fa-solid fa-arrow-right" /></Link>
          </div>
          {medecins.length > 0 && (
            <div className="aps-grid-4">
              {medecins.map((m) => <CarteMedecin key={m.medecin_id} m={m} />)}
            </div>
          )}
          <div className="d-flex justify-content-center mt-4">
            <Link to="/medecin" className="btn btn-primary">
              Voir tous les médecins <i className="fa-solid fa-arrow-right" />
            </Link>
          </div>
        </div>
      </section>

      {/* ============================ ASSURANCES ============================ */}
      <section className="home26-sec">
        <div className="container-aps">
          <div className="aps-sec-head">
            <div>
              <h2 className="aps-h2">Assurances santé</h2>
              <p className="aps-t-s mt-2 mb-0" style={{ maxWidth: 560 }}>
                Compagnies et courtiers partenaires : comparez leurs formules et laissez vos
                coordonnées, un conseiller vous rappelle.
              </p>
            </div>
            <Link to="/assurance" className="aps-lnk">Toutes les assurances <i className="fa-solid fa-arrow-right" /></Link>
          </div>
          {assurances.length > 0 ? (
            <div className="aps-grid-4">
              {assurances.map((x) => <CarteAssurance key={x.service_assurance_id} a={x} />)}
            </div>
          ) : (
            <Link to="/assurance" className="btn btn-outline-primary">Découvrir les assurances</Link>
          )}
        </div>
      </section>

      {/* ============================ APPLICATION MOBILE ============================ */}
      <section className="home26-sec" id="application">
        <div className="container-aps">
          <div className="home26-dl">
            <div className="home26-dl-txt">
              <h2 className="home26-dl-titre">Téléchargez l&apos;application</h2>
              <p className="home26-dl-lead">
                Prenez rendez-vous, consultez en vidéo et retrouvez vos documents :
                tout depuis votre mobile, où que vous soyez.
              </p>
              <BadgesStores apk={apk} />
              {apk.erreur && (
                <div className="alert alert-danger mt-3 mb-0" style={{ maxWidth: 420 }} role="alert">
                  <i className="fa-solid fa-circle-exclamation me-2" />
                  {apk.erreur}
                </div>
              )}
              <ApkPreteModal apk={apk} />
            </div>
            <div className="home26-dl-visuel" aria-hidden="true">
              <div className="home26-dl-disque" />
              <div className="home26-dl-tel">
                <img src={mobileApp} alt="" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================ AVIS ============================ */}
      {avis.length > 0 && (
        <section className="home26-sec">
          <div className="container-aps">
            <div className="aps-sec-head">
              <div>
                <h2 className="aps-h2">Ce que disent nos patients</h2>
                <p className="aps-t-s mt-2 mb-0">Des avis laissés après une consultation, relus avant publication.</p>
              </div>
              <Link to="/avis" className="aps-lnk">Tous les avis <i className="fa-solid fa-arrow-right" /></Link>
            </div>
            <div className="aps-grid-4">
              {avis.map((x) => <AvisCourt key={x.avis_id} a={x} />)}
            </div>
          </div>
        </section>
      )}

      {/* ============================ BANDEAU PROFESSIONNELS ============================ */}
      <section className="home26-sec home26-sec-last" id="rejoindre">
        <div className="container-aps">
          <div className="home26-pro">
            <div>
              <h2 className="aps-h2 mt-2" style={{ color: '#fff' }}>Rejoignez {NOM_MARQUE} et remplissez votre agenda.</h2>
              <p className="home26-pro-txt">
                Médecins, pharmacies, cliniques et assureurs : un profil vérifié, un agenda en ligne
                et de nouveaux patients chaque semaine.
              </p>
            </div>
            <div className="home26-pro-liens">
              <Link to="/devenir-medecin"><i className="fa-solid fa-stethoscope" /><b>Devenir médecin partenaire</b><i className="fa-solid fa-arrow-right" /></Link>
              <Link to="/pharmacie/creation"><i className="fa-solid fa-prescription-bottle-medical" /><b>Inscrire ma pharmacie</b><i className="fa-solid fa-arrow-right" /></Link>
              <Link to="/structure-sante/creation"><i className="fa-solid fa-hospital" /><b>Inscrire ma structure de santé</b><i className="fa-solid fa-arrow-right" /></Link>
              <Link to="/laboratoires/creation"><i className="fa-solid fa-flask-vial" /><b>Inscrire mon laboratoire</b><i className="fa-solid fa-arrow-right" /></Link>
              <Link to="/assurances/creation"><i className="fa-solid fa-shield-heart" /><b>Inscrire mon assurance</b><i className="fa-solid fa-arrow-right" /></Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
