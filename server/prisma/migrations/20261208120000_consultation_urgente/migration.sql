-- Consultation urgente : demande du patient traitée par l'équipe AZA SANTE
-- (back-office), RDV physique créé à l'acceptation, lien de paiement 24 h.
-- CreateEnum
CREATE TYPE "StatutConsultationUrgente" AS ENUM ('nouvelle', 'en_cours', 'lien_envoye', 'proposee', 'payee', 'refusee', 'annulee', 'expiree');

-- AlterEnum


ALTER TYPE "TypeNotification" ADD VALUE 'consultation_urgente_acceptee';
ALTER TYPE "TypeNotification" ADD VALUE 'consultation_urgente_proposee';
ALTER TYPE "TypeNotification" ADD VALUE 'consultation_urgente_refusee';
ALTER TYPE "TypeNotification" ADD VALUE 'consultation_urgente_payee';

-- CreateTable
CREATE TABLE "consultation_urgente" (
    "urgence_id" UUID NOT NULL,
    "numero" SERIAL NOT NULL,
    "patient_id" UUID NOT NULL,
    "pays_id" UUID NOT NULL,
    "specialite_id" UUID NOT NULL,
    "ville_id" UUID NOT NULL,
    "moment" VARCHAR(20) NOT NULL,
    "date_souhaitee" TIMESTAMP(3) NOT NULL,
    "medecins_affiches" JSONB NOT NULL DEFAULT '[]',
    "medecin_choisi_id" UUID,
    "medecin_retenu_id" UUID,
    "rdv_id" UUID,
    "statut" "StatutConsultationUrgente" NOT NULL DEFAULT 'nouvelle',
    "pris_en_charge_par_id" UUID,
    "pris_en_charge_par" VARCHAR(200),
    "pris_en_charge_le" TIMESTAMP(3),
    "motif_refus" VARCHAR(500),
    "traitee_le" TIMESTAMP(3),
    "jeton_hash" VARCHAR(64),
    "jeton_expire_le" TIMESTAMP(3),
    "journal" JSONB NOT NULL DEFAULT '[]',
    "date_creation" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "date_maj" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "consultation_urgente_pkey" PRIMARY KEY ("urgence_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "consultation_urgente_numero_key" ON "consultation_urgente"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_urgente_rdv_id_key" ON "consultation_urgente"("rdv_id");

-- CreateIndex
CREATE UNIQUE INDEX "consultation_urgente_jeton_hash_key" ON "consultation_urgente"("jeton_hash");

-- CreateIndex
CREATE INDEX "consultation_urgente_pays_id_statut_date_creation_idx" ON "consultation_urgente"("pays_id", "statut", "date_creation");

-- CreateIndex
CREATE INDEX "consultation_urgente_patient_id_statut_idx" ON "consultation_urgente"("patient_id", "statut");

-- AddForeignKey
ALTER TABLE "consultation_urgente" ADD CONSTRAINT "consultation_urgente_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("patient_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_urgente" ADD CONSTRAINT "consultation_urgente_pays_id_fkey" FOREIGN KEY ("pays_id") REFERENCES "pays"("pays_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_urgente" ADD CONSTRAINT "consultation_urgente_specialite_id_fkey" FOREIGN KEY ("specialite_id") REFERENCES "specialite"("specialite_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_urgente" ADD CONSTRAINT "consultation_urgente_ville_id_fkey" FOREIGN KEY ("ville_id") REFERENCES "ville"("ville_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_urgente" ADD CONSTRAINT "consultation_urgente_medecin_choisi_id_fkey" FOREIGN KEY ("medecin_choisi_id") REFERENCES "medecin"("medecin_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_urgente" ADD CONSTRAINT "consultation_urgente_medecin_retenu_id_fkey" FOREIGN KEY ("medecin_retenu_id") REFERENCES "medecin"("medecin_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultation_urgente" ADD CONSTRAINT "consultation_urgente_rdv_id_fkey" FOREIGN KEY ("rdv_id") REFERENCES "rendez_vous"("rdv_id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Messages WhatsApp de la consultation urgente (textes modifiables au
-- back-office ; un modèle Meta approuvé est nécessaire pour écrire au
-- patient hors de la fenêtre de 24 h).
INSERT INTO "modele_message_whatsapp" ("code", "libelle", "texte", "date_mise_a_jour") VALUES
('urgence_pin', 'Consultation urgente : code PIN provisoire',
 'Bonjour {patient}, votre compte {marque} est créé. Votre code PIN provisoire : {pin}. Il vous sera demandé de le changer à votre première connexion. Ne le communiquez à personne.', CURRENT_TIMESTAMP),
('urgence_recue', 'Consultation urgente reçue',
 'Bonjour {patient}, {marque} a bien reçu votre demande de consultation urgente {numero} ({specialite}, {ville}). Notre équipe contacte le médecin et vous répond ici très vite. En cas d''urgence vitale, appelez immédiatement les secours.', CURRENT_TIMESTAMP),
('urgence_acceptee', 'Consultation urgente acceptée (lien de paiement)',
 'Bonjour {patient}, bonne nouvelle : {medecin} accepte votre consultation urgente {numero} le {date}. Tarif : {tarif}. Payez avant le {echeance} pour confirmer le rendez-vous : {lien}', CURRENT_TIMESTAMP),
('urgence_proposee', 'Consultation urgente : autre médecin proposé',
 'Bonjour {patient}, {medecin_choisi} n''est pas disponible pour votre consultation urgente {numero}. {medecin} peut vous recevoir le {date} (tarif : {tarif}). Payez avant le {echeance} pour confirmer, ou refusez la proposition : {lien}', CURRENT_TIMESTAMP),
('urgence_refusee', 'Consultation urgente : aucun médecin',
 'Bonjour {patient}, nous n''avons pas pu organiser votre consultation urgente {numero} : {motif}. En cas d''urgence vitale, appelez immédiatement les secours.', CURRENT_TIMESTAMP),
('urgence_payee', 'Consultation urgente payée (confirmation)',
 'Bonjour {patient}, paiement reçu : votre rendez-vous urgent avec {medecin} le {date} est confirmé. Le médecin vous indiquera le lieu de consultation. Votre facture : {lien_facture}', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
