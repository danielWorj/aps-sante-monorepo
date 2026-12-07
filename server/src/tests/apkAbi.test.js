// src/tests/apkAbi.test.js
// APK par architecture : détection de l'ABI (dossiers lib/<abi>/) et choix
// de l'APK active servie (GET /apks/active?abi=).
// Lancement : node --experimental-test-module-mocks --test src/tests/apkAbi.test.js

import test, { mock } from "node:test";
import assert from "node:assert/strict";

import { abiUniqueApk, lireAbisApk } from "../utils/apkVersion.js";

const zip = (b64) => Buffer.from(b64, "base64");
const SPLIT_ARM64 = zip("UEsDBBQAAAAIAE5ch113R9+OBQAAAAoAAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbKuogAEAUEsDBBQAAAAIAE5ch113R9+OBQAAAAoAAAAXAAAAbGliL2FybTY0LXY4YS9saWJhcHAuc2+rqIABAFBLAwQUAAAACABOXIddd0ffjgUAAAAKAAAAGwAAAGxpYi9hcm02NC12OGEvbGliZmx1dHRlci5zb6uogAEAUEsDBBQAAAAIAE5ch113R9+OBQAAAAoAAAALAAAAY2xhc3Nlcy5kZXirqIABAFBLAQIUABQAAAAIAE5ch113R9+OBQAAAAoAAAATAAAAAAAAAAAAAACAAQAAAABBbmRyb2lkTWFuaWZlc3QueG1sUEsBAhQAFAAAAAgATlyHXXdH344FAAAACgAAABcAAAAAAAAAAAAAAIABNgAAAGxpYi9hcm02NC12OGEvbGliYXBwLnNvUEsBAhQAFAAAAAgATlyHXXdH344FAAAACgAAABsAAAAAAAAAAAAAAIABcAAAAGxpYi9hcm02NC12OGEvbGliZmx1dHRlci5zb1BLAQIUABQAAAAIAE5ch113R9+OBQAAAAoAAAALAAAAAAAAAAAAAACAAa4AAABjbGFzc2VzLmRleFBLBQYAAAAABAAEAAgBAADcAAAAAAA=");
const UNIVERSELLE = zip("UEsDBBQAAAAIAE5ch113R9+OBQAAAAoAAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbKuogAEAUEsDBBQAAAAIAE5ch113R9+OBQAAAAoAAAAXAAAAbGliL2FybTY0LXY4YS9saWJhcHAuc2+rqIABAFBLAwQUAAAACABOXIddd0ffjgUAAAAKAAAAGQAAAGxpYi9hcm1lYWJpLXY3YS9saWJhcHAuc2+rqIABAFBLAwQUAAAACABOXIddd0ffjgUAAAAKAAAAFAAAAGxpYi94ODZfNjQvbGliYXBwLnNvq6iAAQBQSwECFAAUAAAACABOXIddd0ffjgUAAAAKAAAAEwAAAAAAAAAAAAAAgAEAAAAAQW5kcm9pZE1hbmlmZXN0LnhtbFBLAQIUABQAAAAIAE5ch113R9+OBQAAAAoAAAAXAAAAAAAAAAAAAACAATYAAABsaWIvYXJtNjQtdjhhL2xpYmFwcC5zb1BLAQIUABQAAAAIAE5ch113R9+OBQAAAAoAAAAZAAAAAAAAAAAAAACAAXAAAABsaWIvYXJtZWFiaS12N2EvbGliYXBwLnNvUEsBAhQAFAAAAAgATlyHXXdH344FAAAACgAAABQAAAAAAAAAAAAAAIABrAAAAGxpYi94ODZfNjQvbGliYXBwLnNvUEsFBgAAAAAEAAQADwEAAOMAAAAAAA==");
const SANS_NATIF = zip("UEsDBBQAAAAIAE5ch113R9+OBQAAAAoAAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbKuogAEAUEsDBBQAAAAIAE5ch113R9+OBQAAAAoAAAALAAAAY2xhc3Nlcy5kZXirqIABAFBLAQIUABQAAAAIAE5ch113R9+OBQAAAAoAAAATAAAAAAAAAAAAAACAAQAAAABBbmRyb2lkTWFuaWZlc3QueG1sUEsBAhQAFAAAAAgATlyHXXdH344FAAAACgAAAAsAAAAAAAAAAAAAAIABNgAAAGNsYXNzZXMuZGV4UEsFBgAAAAACAAIAegAAAGQAAAAAAA==");

test("APK split-per-abi : une seule architecture", () => {
  assert.deepEqual(lireAbisApk(SPLIT_ARM64), ["arm64-v8a"]);
  assert.equal(abiUniqueApk(SPLIT_ARM64), "arm64-v8a");
});

test("APK universelle ou sans code natif : pas d'architecture unique", () => {
  assert.deepEqual(lireAbisApk(UNIVERSELLE).sort(), ["arm64-v8a", "armeabi-v7a", "x86_64"]);
  assert.equal(abiUniqueApk(UNIVERSELLE), null);
  assert.equal(abiUniqueApk(SANS_NATIF), null);
});

// Choix de l'APK active, base simulée.
const apks = [];
mock.module("../lib/prisma.js", {
  defaultExport: {
    mobileApk: {
      findFirst: async ({ where }) =>
        apks
          .filter((a) => a.status === where.status && a.plateforme === where.plateforme && (!("abi" in where) || a.abi === where.abi))
          .sort((x, y) => y.date_upload - x.date_upload)[0] ?? null,
    },
  },
});
const { trouverApkActive } = await import("../controllers/gestionapk.controller.js");

const apk = (id, abi, jour) => ({ id, abi, status: true, plateforme: "android", date_upload: new Date(`2026-12-0${jour}`) });

test("téléphone 32 bits : l'APK 32 bits, jamais la 64 bits", async () => {
  apks.splice(0, apks.length, apk("a64", "arm64-v8a", 3), apk("a32", "armeabi-v7a", 2));
  assert.equal((await trouverApkActive("android", "armeabi-v7a")).id, "a32");
  apks.splice(0, apks.length, apk("a64", "arm64-v8a", 3));
  assert.equal(await trouverApkActive("android", "armeabi-v7a"), null);
});

test("repli sur l'APK universelle, puis défaut 64 bits sans architecture", async () => {
  apks.splice(0, apks.length, apk("u", null, 1), apk("a64", "arm64-v8a", 3));
  assert.equal((await trouverApkActive("android", "armeabi-v7a")).id, "u");
  assert.equal((await trouverApkActive("android", undefined)).id, "a64");
  assert.equal((await trouverApkActive("android", "n-importe-quoi")).id, "a64");
  apks.splice(0, apks.length, apk("a32", "armeabi-v7a", 2));
  assert.equal((await trouverApkActive("android", undefined)).id, "a32");
});

test("Content-Disposition : libellé accentué accepté par Node (plus de 502)", async () => {
  const { dispositionPieceJointe } = await import("../controllers/gestionapk.controller.js");
  const { validateHeaderValue } = await import("node:http");
  const valeur = dispositionPieceJointe("Démo 1.0.1 (build 16) — 64 bits.apk");
  assert.doesNotThrow(() => validateHeaderValue("Content-Disposition", valeur));
  assert.match(valeur, /filename="Demo 1\.0\.1 \(build 16\) - 64 bits\.apk"/);
  assert.match(valeur, /filename\*=UTF-8''D%C3%A9mo%201\.0\.1%20%28build%2016%29%20%E2%80%94%2064%20bits\.apk/);
  assert.throws(() => validateHeaderValue("Content-Disposition", 'attachment; filename="Démo — x.apk"'));
});
