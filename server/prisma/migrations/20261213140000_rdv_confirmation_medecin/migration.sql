-- 13/12/2026 — page /medecin : le médecin confirme la demande AVANT le paiement.
--   Demande créée avant l'OTP (30 min pour ouvrir son espace), puis 4 h pour
--   le médecin, puis délai de paiement T selon la proximité du RDV.

ALTER TABLE "rendez_vous" ADD COLUMN "confirmation_medecin_requise" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rendez_vous" ADD COLUMN "identite_verifiee_le" TIMESTAMP(3);
ALTER TABLE "rendez_vous" ADD COLUMN "confirme_medecin_le" TIMESTAMP(3);

ALTER TYPE "TypeNotification" ADD VALUE IF NOT EXISTS 'rdv_demande_a_confirmer';
ALTER TYPE "TypeNotification" ADD VALUE IF NOT EXISTS 'rdv_demande_confirmee';
ALTER TYPE "TypeNotification" ADD VALUE IF NOT EXISTS 'rdv_demande_refusee';

-- Textes éditables au back-office (WhatsApp > Modèles de messages).
INSERT INTO "modele_message_whatsapp" ("code", "libelle", "texte", "date_mise_a_jour") VALUES
('rdv_demande_medecin', 'Médecin : demande de rendez-vous à confirmer (4 h)',
 'Bonjour Dr {medecin}, nouvelle demande de rendez-vous sur {marque} : {patient}, {date} ({type}). Confirmez ou refusez avant {echeance} : {lien}', CURRENT_TIMESTAMP),
('rdv_demande_confirmee', 'Patient : rendez-vous confirmé par le médecin, lien de paiement',
 'Bonjour {patient}, le Dr {medecin} a confirmé votre rendez-vous du {date}{lieu}. Payez {tarif} avant {echeance} pour le garder : {lien}', CURRENT_TIMESTAMP),
('rdv_demande_refusee', 'Patient : demande refusée ou sans réponse, autres médecins',
 'Bonjour {patient}, le Dr {medecin} n''a pas pu confirmer votre rendez-vous du {date}. Choisissez un autre médecin {specialite} à {ville} : {lien}', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
