-- Inscription patient express : la date de naissance devient facultative
-- (le patient peut la renseigner plus tard depuis son profil).
ALTER TABLE "patient" ALTER COLUMN "date_naissance" DROP NOT NULL;
