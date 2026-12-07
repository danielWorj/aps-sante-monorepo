-- Architecture d'une APK split-per-abi (null = APK universelle).
ALTER TABLE "mobile_apk" ADD COLUMN "abi" VARCHAR(20);

CREATE INDEX "mobile_apk_plateforme_status_abi_idx" ON "mobile_apk"("plateforme", "status", "abi");
