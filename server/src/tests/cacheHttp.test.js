// Cache HTTP et mémoire de l'API (middlewares/cacheHttp.middleware.js).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import {
  cachePriveParDefaut,
  cachePublic,
  invaliderSurEcriture,
  _viderCache,
} from "../middlewares/cacheHttp.middleware.js";

function application() {
  let appels = 0;
  const app = express();
  app.use("/api", cachePriveParDefaut);
  app.use("/api/ref", invaliderSurEcriture("ref"), cachePublic({ groupe: "ref", memoire: true, maxAge: 600, exclure: [/\/detecter/] }));
  app.get("/api/ref/pays", (req, res) => { appels += 1; res.json({ appels }); });
  app.get("/api/ref/detecter", (req, res) => { appels += 1; res.json({ appels }); });
  app.post("/api/ref/pays", (req, res) => res.status(201).json({ ok: true }));
  app.get("/api/prive", (req, res) => res.json({ ok: true }));
  return { app, nbAppels: () => appels };
}

async function demarrer(app) {
  const serveur = app.listen(0);
  await new Promise((r) => serveur.once("listening", r));
  const base = `http://127.0.0.1:${serveur.address().port}`;
  return { base, fermer: () => new Promise((r) => serveur.close(r)) };
}

beforeEach(() => _viderCache());

test("GET quelconque : private, no-cache (revalidation par ETag)", async () => {
  const { app } = application();
  const { base, fermer } = await demarrer(app);
  try {
    const r = await fetch(`${base}/api/prive`);
    assert.equal(r.headers.get("cache-control"), "private, no-cache");
    const etag = r.headers.get("etag");
    assert.ok(etag);
    // http.get plutôt que fetch : fetch ajoute « Cache-Control: no-cache »
    // dès qu'on pose If-None-Match à la main, ce qui empêche le 304.
    const statut = await new Promise((resolve, reject) => {
      http.get(`${base}/api/prive`, { headers: { "If-None-Match": etag } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on("error", reject);
    });
    assert.equal(statut, 304);
  } finally {
    await fermer();
  }
});

test("référentiel anonyme : public + servi depuis la mémoire", async () => {
  const { app, nbAppels } = application();
  const { base, fermer } = await demarrer(app);
  try {
    const r1 = await fetch(`${base}/api/ref/pays`);
    assert.match(r1.headers.get("cache-control"), /^public, max-age=600/);
    assert.equal(r1.headers.get("x-cache"), "MISS");
    const r2 = await fetch(`${base}/api/ref/pays`);
    assert.equal(r2.headers.get("x-cache"), "HIT");
    assert.deepEqual(await r2.json(), { appels: 1 });
    assert.equal(nbAppels(), 1);
  } finally {
    await fermer();
  }
});

test("connecté : ni cache public ni mémoire", async () => {
  const { app, nbAppels } = application();
  const { base, fermer } = await demarrer(app);
  try {
    await fetch(`${base}/api/ref/pays`);
    const r = await fetch(`${base}/api/ref/pays`, { headers: { Authorization: "Bearer x" } });
    assert.equal(r.headers.get("cache-control"), "private, no-cache");
    assert.equal(r.headers.get("x-cache"), null);
    assert.equal(nbAppels(), 2);
  } finally {
    await fermer();
  }
});

test("une écriture réussie vide le groupe", async () => {
  const { app, nbAppels } = application();
  const { base, fermer } = await demarrer(app);
  try {
    await fetch(`${base}/api/ref/pays`);
    await fetch(`${base}/api/ref/pays`, { method: "POST" });
    const r = await fetch(`${base}/api/ref/pays`);
    assert.equal(r.headers.get("x-cache"), "MISS");
    assert.equal(nbAppels(), 2);
  } finally {
    await fermer();
  }
});

test("chemin exclu : pas de cache public", async () => {
  const { app, nbAppels } = application();
  const { base, fermer } = await demarrer(app);
  try {
    await fetch(`${base}/api/ref/detecter`);
    const r = await fetch(`${base}/api/ref/detecter`);
    assert.equal(r.headers.get("cache-control"), "private, no-cache");
    assert.equal(nbAppels(), 2);
  } finally {
    await fermer();
  }
});
