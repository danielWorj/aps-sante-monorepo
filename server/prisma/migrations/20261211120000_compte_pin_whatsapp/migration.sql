-- Prise de RDV depuis la page Médecins (mobile) : le visiteur ne choisit plus
-- de code PIN. Son compte patient est créé avec un PIN PROVISOIRE envoyé sur
-- son numéro WhatsApp (il le changera à sa première connexion).
-- Texte éditable au back-office (WhatsApp > Modèles de messages).
INSERT INTO "modele_message_whatsapp" ("code", "libelle", "texte", "date_mise_a_jour") VALUES
('compte_pin', 'Compte patient : code PIN provisoire (prise de RDV)',
 'Bonjour {patient}, votre compte {marque} est créé. Votre code PIN provisoire : {pin}. Connectez-vous avec votre numéro et ce code pour suivre votre rendez-vous ; il vous sera demandé de le changer à la première connexion. Ne le communiquez à personne.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
