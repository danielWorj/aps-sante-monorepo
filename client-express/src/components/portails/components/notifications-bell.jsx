// notifications-bell.jsx
//
// Cloche de notifications in-app (politique de fonds v2, point E). Interrogation
// toutes les 60 s, en pause quand l'onglet est masqué. Un clic marque la
// notification lue puis mène à la page des rendez-vous.
// Design (validé le 08/12/2026) : tuile d'icône colorée selon le type, non lues
// sur fond vert clair, heure relative, groupes Aujourd'hui / Hier / Plus tôt,
// date et lieu du RDV en étiquettes, bouton d'action, onglets Toutes / Non lues.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  listerNotifications, marquerNotificationLue, marquerToutesLues,
} from '../../../services/fondsService';
import './notifications-bell.css';

const INTERVALLE_MS = 60000;
const ICONES = {
  rdv_a_reprogrammer: 'fa-calendar-xmark',
  rdv_reprogrammation_proposee: 'fa-calendar-plus',
  rdv_reprogrammation_acceptee: 'fa-calendar-check',
  // D8 : le médecin n'est notifié qu'à la confirmation du paiement (cree -> confirme).
  rdv_paye: 'fa-circle-check',
  // RDV physique accepté par le médecin (ou lieu modifié) : le patient reçoit date + lieu.
  rdv_accepte: 'fa-location-dot',
  // Abonnement de présence du médecin : activation, rappel d'échéance.
  abonnement_presence_active: 'fa-id-card-clip',
  abonnement_presence_echeance: 'fa-hourglass-half',
  // RDV aléatoire : nouvelle demande (médecin), réponse d'un médecin, demande expirée (patient).
  offre_rdv_nouvelle: 'fa-bullhorn',
  offre_rdv_reponse: 'fa-user-doctor',
  offre_rdv_expiree: 'fa-hourglass-end',
  // RDV aléatoire : candidature du médecin retenue / non retenue par le patient.
  offre_rdv_candidature_retenue: 'fa-handshake',
  offre_rdv_candidature_non_retenue: 'fa-circle-xmark',
  // Rappels de RDV : J-3, J-1, H-3, à l'heure.
  rdv_rappel: 'fa-bell',
  // Téléconsultation : le médecin a lancé la visio (patient).
  rdv_visio_demarree: 'fa-video',
  // Téléconsultation : durée maximale bientôt atteinte, l'appel sera coupé (médecin et patient).
  rdv_visio_fin_proche: 'fa-hourglass-end',
  // Demande non confirmée par le médecin dans le délai : créneau libéré (patient).
  rdv_confirmation_expiree: 'fa-calendar-xmark',
  // Espace pharmacie / centre de santé : message reçu via la fiche publique.
  message_fiche_recu: 'fa-envelope',
  // Le médecin a changé le type du RDV (physique <-> téléconsultation) (patient).
  rdv_type_modifie: 'fa-right-left',
  // Demande directe (médecin sans créneau libre) : reçue (médecin), acceptée / refusée (patient).
  demande_rdv_directe: 'fa-calendar-plus',
  demande_rdv_directe_acceptee: 'fa-calendar-check',
  demande_rdv_directe_refusee: 'fa-user-xmark',
  // Téléconsultation refusée faute de RDV physique effectué avec ce médecin (patient).
  rdv_teleconsultation_refusee: 'fa-video-slash',
  // Portail assurance : nouvelle demande de mise en relation, abonnement de la fiche.
  mise_en_relation_recue: 'fa-inbox',
  abonnement_assurance_active: 'fa-id-card',
  abonnement_assurance_echeance: 'fa-hourglass-half',
  // Réputation médecin : invitation à noter (patient), avis publié (médecin), réponse du médecin (patient).
  avis_medecin_invitation: 'fa-star',
  avis_medecin_publie: 'fa-star-half-stroke',
  avis_medecin_reponse: 'fa-reply',
};
// Teinte de la tuile d'icône selon le type.
const TEINTES_CORAIL = new Set([
  'rdv_a_reprogrammer', 'rdv_confirmation_expiree', 'offre_rdv_expiree', 'offre_rdv_candidature_non_retenue',
  'demande_rdv_directe_refusee', 'rdv_teleconsultation_refusee', 'rdv_visio_fin_proche',
]);
function teinte(n) {
  if (TEINTES_CORAIL.has(n.type)) return 'corail';
  if (n.type.startsWith('rdv_visio') || n.donnees?.type_rdv === 'teleconsultation') return 'violet';
  if (n.type.startsWith('avis_') || n.type.startsWith('abonnement_')) return 'ambre';
  if (n.type === 'message_fiche_recu' || n.type === 'mise_en_relation_recue') return 'bleu';
  return 'vert';
}

// Bouton d'action, seulement sur une notification non lue qui attend un geste.
// Il mène à la même page qu'un clic sur la notification.
function libelleAction(n) {
  switch (n.type) {
    case 'rdv_paye': return n.donnees?.type_rdv === 'physique' ? 'Accepter et indiquer le lieu' : null;
    case 'rdv_visio_demarree': return 'Rejoindre la visio';
    case 'rdv_reprogrammation_proposee': return 'Répondre';
    case 'demande_rdv_directe': return 'Accepter ou refuser';
    case 'demande_rdv_directe_acceptee': return 'Payer pour confirmer';
    case 'offre_rdv_reponse': return 'Voir les médecins';
    case 'avis_medecin_invitation': return 'Donner mon avis';
    default: return null;
  }
}

const debutJour = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const JOUR_MS = 86400000;
const hhmm = (d) => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/** « Aujourd'hui » | « Hier » | « Plus tôt » */
function groupeDe(iso, maintenant) {
  const ecart = Math.round((debutJour(maintenant) - debutJour(new Date(iso))) / JOUR_MS);
  if (ecart <= 0) return "Aujourd'hui";
  if (ecart === 1) return 'Hier';
  return 'Plus tôt';
}

/** « à l'instant », « il y a 5 min », « il y a 2 h », « 08:00 », « Hier, 18:42 », « 3 déc. » */
function quand(iso, maintenant) {
  const d = new Date(iso);
  const minutes = Math.floor((maintenant - d) / 60000);
  const groupe = groupeDe(iso, maintenant);
  if (groupe === "Aujourd'hui") {
    if (minutes < 1) return "à l'instant";
    if (minutes < 60) return `il y a ${minutes} min`;
    if (minutes < 6 * 60) return `il y a ${Math.floor(minutes / 60)} h`;
    return hhmm(d);
  }
  if (groupe === 'Hier') return `Hier, ${hhmm(d)}`;
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

/** Date d'un RDV en étiquette : « Aujourd'hui · 16:00 », « Demain · 08:00 », « Mer. 9 déc. · 08:00 ». */
function dateEtiquette(iso, maintenant) {
  const d = new Date(iso);
  const ecart = Math.round((debutJour(d) - debutJour(maintenant)) / JOUR_MS);
  let jour;
  if (ecart === 0) jour = "Aujourd'hui";
  else if (ecart === 1) jour = 'Demain';
  else jour = majuscule(d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }));
  return `${jour} · ${hhmm(d)}`;
}

function Etiquettes({ n, maintenant }) {
  const d = n.donnees || {};
  const video = d.type_rdv === 'teleconsultation';
  const items = [];
  if (d.date_creneau) {
    items.push({ cle: 'date', icone: 'fa-regular fa-calendar', texte: dateEtiquette(d.date_creneau, maintenant), ton: video ? 'violet' : 'vert' });
  } else if (d.date_souhaitee) {
    items.push({ cle: 'date', icone: 'fa-regular fa-calendar', texte: `Demandé pour ${dateEtiquette(d.date_souhaitee, maintenant).toLowerCase()}`, ton: video ? 'violet' : 'vert' });
  }
  if (typeof d.lieu_rdv === 'string' && d.lieu_rdv.trim()) {
    items.push({ cle: 'lieu', icone: 'fa-solid fa-location-dot', texte: d.lieu_rdv.trim() });
  } else if (video && items.length) {
    items.push({ cle: 'video', icone: 'fa-solid fa-video', texte: 'Vidéo' });
  }
  if (!items.length) return null;
  return (
    <span className="notif26-etiquettes">
      {items.map((e) => (
        <span key={e.cle} className={`notif26-etiquette ${e.ton ? `is-${e.ton}` : ''}`} title={e.texte}>
          <i className={e.icone} aria-hidden="true" /><span>{e.texte}</span>
        </span>
      ))}
    </span>
  );
}

const GROUPES = ["Aujourd'hui", 'Hier', 'Plus tôt'];

/** @param {{ cheminRdv: string }} props  page cible au clic (portail médecin ou patient) */
export default function NotificationsBell({ cheminRdv }) {
  const navigate = useNavigate();
  const racine = useRef(null);
  const [ouvert, setOuvert] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [nonLues, setNonLues] = useState(0);
  const [onglet, setOnglet] = useState('toutes');
  // Heure de référence pour les libellés relatifs, figée à l'ouverture du panneau.
  const [maintenant, setMaintenant] = useState(() => new Date());

  const charger = useCallback(async () => {
    try {
      const d = await listerNotifications({ limit: 30 });
      setNotifications(d.notifications || []);
      setNonLues(d.non_lues || 0);
    } catch { /* silencieux : une panne de notifications ne doit jamais gêner le portail */ }
  }, []);

  useEffect(() => {
    charger();
    const id = setInterval(() => { if (!document.hidden) charger(); }, INTERVALLE_MS);
    return () => clearInterval(id);
  }, [charger]);

  useEffect(() => {
    if (!ouvert) return undefined;
    const dehors = (e) => { if (racine.current && !racine.current.contains(e.target)) setOuvert(false); };
    const echap = (e) => { if (e.key === 'Escape') setOuvert(false); };
    document.addEventListener('mousedown', dehors);
    document.addEventListener('keydown', echap);
    return () => {
      document.removeEventListener('mousedown', dehors);
      document.removeEventListener('keydown', echap);
    };
  }, [ouvert]);

  const basculer = () => {
    if (!ouvert) setMaintenant(new Date());
    setOuvert((v) => !v);
  };

  const ouvrirNotification = async (n) => {
    setOuvert(false);
    if (!n.lue_le) {
      setNotifications((p) => p.map((x) => (x.notification_id === n.notification_id ? { ...x, lue_le: new Date().toISOString() } : x)));
      setNonLues((c) => Math.max(0, c - 1));
      try { await marquerNotificationLue(n.notification_id); } catch { /* idempotent, rechargé au prochain cycle */ }
    }
    // Une notification peut porter sa propre page (ex. abonnement de présence).
    const lien = n.donnees?.lien;
    navigate(typeof lien === 'string' && lien.startsWith('/') && !lien.startsWith('//') ? lien : cheminRdv);
  };

  const toutLire = async () => {
    try { await marquerToutesLues(); await charger(); } catch { /* ignoré */ }
  };

  const groupes = useMemo(() => {
    const visibles = onglet === 'non_lues' ? notifications.filter((n) => !n.lue_le) : notifications;
    const parGroupe = new Map(GROUPES.map((g) => [g, []]));
    for (const n of visibles) parGroupe.get(groupeDe(n.date_creation, maintenant)).push(n);
    return GROUPES.map((g) => [g, parGroupe.get(g)]).filter(([, liste]) => liste.length);
  }, [notifications, onglet, maintenant]);

  return (
    <div className="position-relative" ref={racine}>
      <button type="button" className={`btn btn-ghost btn-sm-aps btn-icon position-relative notif26-cloche ${ouvert ? 'is-open' : ''}`}
        aria-label={`Notifications${nonLues ? ` (${nonLues} non lues)` : ''}`}
        aria-expanded={ouvert} onClick={basculer}>
        <i className="fa-solid fa-bell"></i>
        {nonLues > 0 && <span className="notif26-badge">{nonLues > 9 ? '9+' : nonLues}</span>}
      </button>

      {ouvert && (
        <div className="notif26-panneau" role="dialog" aria-label="Notifications">
          <div className="notif26-tete">
            <h2>Notifications</h2>
            {nonLues > 0 && <span className="notif26-compte">{nonLues} non lue{nonLues > 1 ? 's' : ''}</span>}
            {nonLues > 0 && (
              <button type="button" className="notif26-tout" onClick={toutLire}>
                <i className="fa-solid fa-check-double" aria-hidden="true" />
                <span className="notif26-tout-long">Tout marquer comme lu</span><span className="notif26-tout-court">Tout lire</span>
              </button>
            )}
          </div>

          {notifications.length > 0 && (
            <div className="notif26-onglets" role="tablist">
              <button type="button" role="tab" aria-selected={onglet === 'toutes'} className={`notif26-onglet ${onglet === 'toutes' ? 'is-act' : ''}`} onClick={() => setOnglet('toutes')}>Toutes</button>
              <button type="button" role="tab" aria-selected={onglet === 'non_lues'} className={`notif26-onglet ${onglet === 'non_lues' ? 'is-act' : ''}`} onClick={() => setOnglet('non_lues')}>
                Non lues{nonLues > 0 ? ` (${nonLues})` : ''}
              </button>
            </div>
          )}

          <div className="notif26-liste">
            {notifications.length === 0 ? (
              <div className="notif26-vide">
                <span className="notif26-ic is-vert"><i className="fa-regular fa-bell" /></span>
                <b>Vous êtes à jour</b>
                <p>Vos rappels de rendez-vous et messages apparaîtront ici.</p>
              </div>
            ) : groupes.length === 0 ? (
              <div className="notif26-vide is-court"><p>Aucune notification non lue.</p></div>
            ) : groupes.map(([groupe, liste]) => (
              <div key={groupe}>
                <div className="notif26-groupe">{groupe}</div>
                {liste.map((n) => {
                  const nonLue = !n.lue_le;
                  const action = nonLue ? libelleAction(n) : null;
                  return (
                    <button type="button" key={n.notification_id} onClick={() => ouvrirNotification(n)}
                      className={`notif26-item ${nonLue ? 'is-nonlue' : ''}`}>
                      <span className={`notif26-ic is-${teinte(n)}`}>
                        <i className={`fa-solid ${ICONES[n.type] || 'fa-bell'}`} aria-hidden="true" />
                      </span>
                      <span className="notif26-corps">
                        <span className="notif26-l1">
                          <span className="notif26-titre">{n.titre}</span>
                          <span className="notif26-quand">{quand(n.date_creation, maintenant)}</span>
                          {nonLue && <span className="notif26-point" aria-label="non lue" />}
                        </span>
                        {n.message && <span className="notif26-msg">{n.message}</span>}
                        <Etiquettes n={n} maintenant={maintenant} />
                        {action && <span className="notif26-action">{action} <i className="fa-solid fa-arrow-right" aria-hidden="true" /></span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {cheminRdv && (
            <div className="notif26-pied">
              <button type="button" onClick={() => { setOuvert(false); navigate(cheminRdv); }}>
                Voir les rendez-vous <i className="fa-solid fa-arrow-right" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
