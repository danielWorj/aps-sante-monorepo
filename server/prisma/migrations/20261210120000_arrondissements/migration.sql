-- Arrondissements : regroupent des villes d'un même pays. Quand une ville
-- n'a aucun professionnel, la recherche guidée propose ceux des autres villes
-- du même arrondissement.
-- CreateTable
CREATE TABLE "arrondissement" (
    "arrondissement_id" UUID NOT NULL,
    "pays_id" UUID NOT NULL,
    "nom" VARCHAR(150) NOT NULL,

    CONSTRAINT "arrondissement_pkey" PRIMARY KEY ("arrondissement_id")
);

-- CreateIndex
CREATE INDEX "arrondissement_pays_id_idx" ON "arrondissement"("pays_id");

-- CreateIndex
CREATE UNIQUE INDEX "arrondissement_pays_id_nom_key" ON "arrondissement"("pays_id", "nom");

-- AddForeignKey
ALTER TABLE "arrondissement" ADD CONSTRAINT "arrondissement_pays_id_fkey" FOREIGN KEY ("pays_id") REFERENCES "pays"("pays_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "ville" ADD COLUMN "arrondissement_id" UUID;

-- CreateIndex
CREATE INDEX "ville_arrondissement_id_idx" ON "ville"("arrondissement_id");

-- AddForeignKey
ALTER TABLE "ville" ADD CONSTRAINT "ville_arrondissement_id_fkey" FOREIGN KEY ("arrondissement_id") REFERENCES "arrondissement"("arrondissement_id") ON DELETE SET NULL ON UPDATE CASCADE;
