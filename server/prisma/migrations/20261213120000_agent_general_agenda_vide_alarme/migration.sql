-- 13/12/2026 (maquette mobile/modifications-client-express.html) :
--   1. Agents généraux : nouveau type d'acteur d'assurance.
--   2. Rappel « disponibilités vides » au médecin (push + cloche + WhatsApp),
--      au plus une fois par semaine.
--   3. Alarme du médecin pour les demandes à confirmer : prochaine sonnerie
--      (relance toutes les 30 min jusqu'à la fin du délai).

ALTER TYPE "TypeActeurAssurance" ADD VALUE IF NOT EXISTS 'agent_general';
ALTER TYPE "TypeNotification" ADD VALUE IF NOT EXISTS 'agenda_vide';

ALTER TABLE "medecin" ADD COLUMN "rappel_agenda_vide_le" TIMESTAMP(3);
ALTER TABLE "rendez_vous" ADD COLUMN "alarme_relance_le" TIMESTAMP(3);
ALTER TABLE "offre_rdv" ADD COLUMN "alarme_relance_le" TIMESTAMP(3);

-- Texte WhatsApp éditable au back-office (WhatsApp > Modèles de messages).
INSERT INTO "modele_message_whatsapp" ("code", "libelle", "texte", "date_mise_a_jour") VALUES
('agenda_vide', 'Médecin : disponibilités vides pour les 7 prochains jours',
 'Bonjour Dr {medecin}, vos disponibilités sont vides pour les 7 prochains jours sur {marque} : les patients ne peuvent pas prendre rendez-vous avec vous. Pensez à ajouter des créneaux dans votre agenda : {lien}', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
