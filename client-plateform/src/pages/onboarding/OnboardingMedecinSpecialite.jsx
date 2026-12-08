import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { listerSpecialites } from '../../services/medecinService';
import OnboardingProgress from './OnboardingProgess';
import OnboardingSkip from './OnboardingSkip';
import OnboardingLogo from './OnboardingLogo';
import PastilleMedecins from '../../components/ui/PastilleMedecins';

/**
 * Écran 1.1.2 — Choix de la spécialité (étape 2/2 du sous-parcours
 * "Médecins et professionnels", après la ville — voir Écran 1.1.1).
 *
 * Charge le référentiel des spécialités via listerSpecialites()
 * (medecinService.js, GET /specialites, public) et le présente sous
 * forme de cartes sélectionnables (pattern ".service-type-grid /
 * .opt-card" déjà utilisé dans Home.jsx et creationMedecin.jsx — aucune
 * nouvelle classe CSS nécessaire).
 *
 * pays_exercice_id et ville_exercice_id sont repris tels quels des
 * query params (renseignés par l'Écran 1.1.1) et transmis à l'Écran
 * 1.1.3 (liste des médecins obtenus, = /medecin déjà existant) dès le
 * clic sur une spécialité (pas de bouton de validation supplémentaire).
 *
 * Le lien "Retour" renvoie vers l'Écran 1.1.1 en conservant le pays et
 * la ville déjà choisis (le croquis note explicitement qu'on peut
 * "passer de 1.1.2 → 1.1.1"), pour ne pas faire perdre ce choix à
 * l'utilisateur qui veut seulement le corriger.
 */
export default function OnboardingMedecinSpecialite() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const paysId = searchParams.get('pays_exercice_id') || '';
  const villeId = searchParams.get('ville_exercice_id') || '';
  const villeNom = searchParams.get('ville_nom') || '';

  const [specialites, setSpecialites] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState(null);

  useEffect(() => {
    let annule = false;
    setChargement(true);
    setErreur(null);
    // Nombre de médecins activés par spécialité dans le pays choisi (0 compris),
    // la plus fournie d'abord (tri fait par le serveur).
    listerSpecialites(undefined, { avecNombreMedecins: true, paysId })
      .then((donnees) => {
        if (!annule) setSpecialites(donnees || []);
      })
      .catch((err) => {
        if (!annule) setErreur(err.message || 'Impossible de charger la liste des spécialités.');
      })
      .finally(() => {
        if (!annule) setChargement(false);
      });
    return () => {
      annule = true;
    };
  }, [paysId]);

  const totalMedecins = specialites.reduce((n, s) => n + (Number(s.nombre_medecins) || 0), 0);

  // « Toutes les spécialités » : liste des médecins de la ville, sans filtre.
  function voirToutesSpecialites() {
    const params = new URLSearchParams({ pays_exercice_id: paysId, ville_exercice_id: villeId });
    navigate(`/medecin?${params.toString()}`);
  }

  // Un clic sur une spécialité ouvre directement la liste des médecins.
  function choisirSpecialite(specialiteId) {
    const params = new URLSearchParams({
      specialite_id: specialiteId,
      pays_exercice_id: paysId,
      ville_exercice_id: villeId,
    });
    navigate(`/medecin?${params.toString()}`);
  }

  function retourEtapeVille() {
    const params = new URLSearchParams({ pays_exercice_id: paysId, ville_exercice_id: villeId });
    navigate(`/onboarding/medecins/ville?${params.toString()}`);
  }

  // Étape accédée directement sans être passé par le choix de ville
  // (lien partagé, retour navigateur après nettoyage des query
  // params...) : on renvoie vers l'étape 1.1.1 plutôt que d'afficher
  // un écran de spécialités sans ville de recherche.
  if (!paysId || !villeId) {
    return <Navigate to="/onboarding/medecins/ville" replace />;
  }

  return (
    <section className="onboarding-shell onboarding-shell-top">
      <div className="container-aps onboarding-container-lg">
        <OnboardingLogo />
        <OnboardingProgress current={2} total={2} />

        <span className="eyebrow">Médecins et autres professionnels</span>
        <h1 style={{ fontSize: '1.6rem', marginTop: '.5rem' }}>Quelle spécialité recherchez-vous ?</h1>
        {villeNom && (
          <p className="mb-4">
            Recherche à : <strong>{villeNom}</strong>
          </p>
        )}

        {chargement && (
          <div className="info-card" style={{ padding: '2rem', textAlign: 'center' }}>
            Chargement des spécialités...
          </div>
        )}

        {!chargement && erreur && (
          <div className="info-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--danger, #c0392b)' }}>
            {erreur}
          </div>
        )}

        {!chargement && !erreur && specialites.length === 0 && (
          <div className="info-card" style={{ padding: '2rem', textAlign: 'center' }}>
            Aucune spécialité disponible pour le moment.
          </div>
        )}

        {!chargement && !erreur && specialites.length > 0 && (
          <button type="button" className="onboarding-toutes-specialites" onClick={voirToutesSpecialites}>
            <span>Toutes les spécialités</span>
            <PastilleMedecins nombre={totalMedecins} compact />
            <i className="fa-solid fa-chevron-right" />
          </button>
        )}

        {!chargement && !erreur && specialites.length > 0 && (
          <div className="service-type-grid onboarding-specialite-grid">
            {specialites.map((s) => (
              <button
                type="button"
                className="service-type-opt"
                key={s.specialite_id}
                onClick={() => choisirSpecialite(s.specialite_id)}
                style={{ background: 'none', border: 0, padding: 0 }}
              >
                <span className="opt-card">
                  <i className="fa-solid fa-stethoscope" />
                  {s.nom}
                  <PastilleMedecins nombre={s.nombre_medecins} compact />
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="form-nav-actions">
          <button type="button" className="btn btn-ghost" onClick={retourEtapeVille}>
            <i className="fa-solid fa-arrow-left" /> Retour
          </button>
        </div>

        <OnboardingSkip />
      </div>
    </section>
  );
}
