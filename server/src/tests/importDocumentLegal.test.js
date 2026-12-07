// src/tests/importDocumentLegal.test.js
// Import d'un PDF ou d'un Word (.docx) dans un brouillon de document légal
// (lib/importDocumentLegal.js) : reconstruction de la structure d'un PDF à
// partir des lignes positionnées, conversion Word, fichiers refusés.
// Lancement : node --experimental-test-module-mocks --test src/tests/importDocumentLegal.test.js

import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import express from "express";

test.mock.module("../lib/prisma.js", { defaultExport: {} });

const {
  ErreurImport,
  formatFichier,
  importerFichierDocumentLegal,
  lignesDepuisMorceaux,
  niveauxDepuisRangs,
  rangNumerotation,
  structurerHtmlWord,
  structurerPages,
} = await import("../lib/importDocumentLegal.js");

// ── Outils : page PDF simulée (A4, marge 60, texte 11 pt, interligne 13) ──
const LONG = "Le présent texte décrit les obligations des parties et se poursuit jusqu'au bord droit de la page";
function page(lignes, { y0 = 780 } = {}) {
  let y = y0;
  const morceaux = [];
  for (const l of lignes) {
    if (l.saut) { y -= l.saut; continue; }
    const taille = l.taille ?? 11;
    morceaux.push({
      t: l.t,
      x: l.x ?? 60,
      y,
      largeur: l.largeur ?? (l.plein ? 475 : Math.min(475, l.t.length * 5)),
      taille,
      gras: !!l.gras,
    });
    y -= l.interligne ?? 13;
  }
  return { hauteur: 842, lignes: lignesDepuisMorceaux(morceaux) };
}

test("rangs de numérotation et niveaux resserrés à partir de h2", () => {
  assert.equal(rangNumerotation("Chapitre II – Services"), 1);
  assert.equal(rangNumerotation("Article 3 – Paiement"), 3);
  assert.equal(rangNumerotation("ARTICLE PREMIER : OBJET"), 3);
  assert.equal(rangNumerotation("2.1 Création du compte"), 4);
  assert.equal(rangNumerotation("2.1.3 Détail"), 5);
  assert.equal(rangNumerotation("Préambule"), null);
  assert.deepEqual(niveauxDepuisRangs([3, 4, 3, 5]), [2, 3, 2, 4]);
  assert.deepEqual(niveauxDepuisRangs([4, 5, 4]), [2, 3, 2]);
});

test("morceaux d'une même ligne : espaces déduits, gras hors espace", () => {
  const [ligne] = lignesDepuisMorceaux([
    { t: "un mot en", x: 60, y: 700, largeur: 45, taille: 11 },
    { t: "gras", x: 109, y: 700, largeur: 20, taille: 11, gras: true },
    { t: "ici", x: 133, y: 700, largeur: 12, taille: 11 },
  ]);
  assert.equal(ligne.texte, "un mot en gras ici");
  assert.deepEqual(ligne.segments.map((s) => [s.t, s.gras]), [["un mot en ", false], ["gras", true], [" ici", false]]);
});

test("PDF : titre, articles, sous-articles, paragraphes, listes, pieds de page", () => {
  const p1 = page([
    { t: "CONDITIONS GÉNÉRALES D'UTILISATION", taille: 20, x: 120, interligne: 30 },
    { t: "Article 1 – Objet", gras: true, taille: 13, interligne: 20 },
    { t: LONG, plein: true },
    { t: LONG, plein: true },
    { t: "fin du premier paragraphe." },
    { saut: 8 },
    { t: "Second paragraphe court." },
    { saut: 8 },
    { t: "Article 2 – Compte", gras: true, taille: 13, interligne: 20 },
    { t: "2.1 Création", gras: true },
    { t: "L'utilisateur doit :" },
    { t: "• fournir une adresse valide ;" },
    { t: "• garder son code secret." },
    { t: "a) premier cas ;" },
    { t: "b) second cas." },
  ]);
  p1.lignes.push(...lignesDepuisMorceaux([{ t: "Page 1 / 2", x: 280, y: 30, largeur: 40, taille: 8 }]));
  const p2 = page([{ t: "Article 3 – Fin", gras: true, taille: 13, interligne: 20 }, { t: "Dernier texte." }]);
  p2.lignes.push(...lignesDepuisMorceaux([{ t: "Page 2 / 2", x: 280, y: 30, largeur: 40, taille: 8 }]));

  const r = structurerPages([p1, p2]);
  assert.equal(r.titre, "Conditions générales d'utilisation");
  assert.equal(r.entetesRetires, 2);
  assert.equal(
    r.html,
    [
      "<h2>Article 1 – Objet</h2>",
      `<p>${LONG} ${LONG} fin du premier paragraphe.</p>`,
      "<p>Second paragraphe court.</p>",
      "<h2>Article 2 – Compte</h2>",
      "<h3>2.1 Création</h3>",
      "<p>L'utilisateur doit :</p>",
      "<ul><li>fournir une adresse valide ;</li><li>garder son code secret.</li></ul>",
      "<ol><li>premier cas ;</li><li>second cas.</li></ol>",
      "<h2>Article 3 – Fin</h2>",
      "<p>Dernier texte.</p>",
    ].join("\n")
  );
});

test("PDF : paragraphe coupé par un saut de page, « article » cité dans le texte", () => {
  const p1 = page([
    { t: "Article 1 – Objet", gras: true },
    { t: LONG, plein: true },
    { t: LONG, plein: true },
  ]);
  const p2 = page([
    { t: "suite sur la page suivante, conformément à l'article 5." },
    { saut: 8 },
    { t: "Article 2 – Durée", gras: true },
    { t: LONG, plein: true },
    { t: "Article 7 de la loi applicable, cité en début de ligne d'un paragraphe qui continue", plein: true },
    { t: "encore ici." },
  ]);
  const r = structurerPages([p1, p2]);
  assert.equal(
    r.html,
    [
      "<h2>Article 1 – Objet</h2>",
      `<p>${LONG} ${LONG} suite sur la page suivante, conformément à l'article 5.</p>`,
      "<h2>Article 2 – Durée</h2>",
      `<p>${LONG} Article 7 de la loi applicable, cité en début de ligne d'un paragraphe qui continue encore ici.</p>`,
    ].join("\n")
  );
});

test("PDF : alinéas (première ligne en retrait) ≠ liste ; liste sans puce en retrait", () => {
  const r = structurerPages([
    page([
      { t: "Article 1 – Objet", gras: true },
      { t: LONG, x: 90, largeur: 445 },
      { t: LONG, plein: true },
      { t: "fin." },
      { t: LONG, x: 90, largeur: 445 },
      { t: "fin aussi." },
      { t: "Sont concernés :" },
      { t: "les patients ;", x: 90 },
      { t: "les médecins.", x: 90 },
    ]),
  ]);
  assert.equal(
    r.html,
    [
      "<h2>Article 1 – Objet</h2>",
      `<p>${LONG} ${LONG} fin.</p>`,
      `<p>${LONG} fin aussi.</p>`,
      "<p>Sont concernés :</p>",
      "<ul><li>les patients ;</li><li>les médecins.</li></ul>",
    ].join("\n")
  );
});

test("Word : titres en gras sans style deviennent titres, premier = titre du document", () => {
  const r = structurerHtmlWord(
    "<p><strong>CONDITIONS GÉNÉRALES</strong></p><p><strong>ARTICLE 1 : OBJET</strong></p><p>Texte  du   corps.</p>" +
      "<p><strong>1.1 Détail</strong></p><p>Avec <strong>gras</strong> au milieu.</p>"
  );
  assert.equal(r.titre, "Conditions générales");
  assert.equal(r.html, "<h2>ARTICLE 1 : OBJET</h2><p>Texte du corps.</p><h3>1.1 Détail</h3><p>Avec <strong>gras</strong> au milieu.</p>");
});

test("Word : titres commençant au niveau 2 de Word remontés en h2", () => {
  const r = structurerHtmlWord("<h1>CGU</h1><h3>Article 1</h3><p>x</p><h4>1.1</h4>");
  assert.equal(r.titre, "CGU");
  assert.equal(r.html, "<h2>Article 1</h2><p>x</p><h3>1.1</h3>");
});

/** Fichier .docx minimal (styles Word intégrés : Title, Heading 1). */
async function docx(corpsXml) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file("_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/_rels/document.xml.rels",
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  zip.file("word/styles.xml",
    '<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:styleId="Titre"><w:name w:val="Title"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Titre1"><w:name w:val="heading 1"/></w:style></w:styles>');
  zip.file("word/document.xml",
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    corpsXml + "</w:body></w:document>");
  return zip.generateAsync({ type: "nodebuffer" });
}
const para = (texte, style) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${texte}</w:t></w:r></w:p>`;

test("Word (.docx) : styles Titre et Titre 1 reconnus, texte nettoyé", async () => {
  const corps = "Le service est fourni par la plateforme aux patients et aux professionnels de santé inscrits. ";
  const fichier = await docx(
    para("Conditions générales d'utilisation", "Titre") +
      para("Article 1 – Objet", "Titre1") + para(corps.repeat(2)) +
      para("Article 2 – Compte", "Titre1") + para(corps)
  );
  assert.equal(formatFichier(fichier, "cgu.docx"), "docx");
  const r = await importerFichierDocumentLegal(fichier, "cgu.docx");
  assert.equal(r.format, "docx");
  assert.equal(r.titre, "Conditions générales d'utilisation");
  assert.match(r.contenu_html, /^<h2>Article 1 – Objet<\/h2><p>Le service est fourni/);
  assert.match(r.contenu_html, /<h2>Article 2 – Compte<\/h2>/);
  assert.deepEqual(r.avertissements, []);
});

test("fichiers refusés : format inconnu, ancien .doc, PDF sans texte", async () => {
  const texte = Buffer.from("ceci n'est pas un document");
  assert.equal(formatFichier(texte, "a.txt"), null);
  await assert.rejects(importerFichierDocumentLegal(texte, "a.txt"), ErreurImport);
  await assert.rejects(importerFichierDocumentLegal(texte, "cgu.doc"), /\.doc\)/);

  // PDF valide d'une page vide (aucun texte) : document scanné ou vide.
  const objets = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>",
  ];
  let pdf = "%PDF-1.4\n";
  const positions = objets.map((o, i) => {
    const pos = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  pdf += positions.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const fichier = Buffer.from(pdf, "latin1");
  assert.equal(formatFichier(fichier, "scan.pdf"), "pdf");
  await assert.rejects(importerFichierDocumentLegal(fichier, "scan.pdf"), /ne contient pas de texte/);
});

test("route d'import : multipart → JSON, erreurs 400 / 422", async () => {
  const { gererTeleversementDocumentLegal } = await import("../middlewares/upload.middleware.js");
  const { importerFichierDocumentLegalCtrl } = await import("../controllers/documentLegal.controller.js");
  const app = express();
  app.post("/importer", gererTeleversementDocumentLegal, importerFichierDocumentLegalCtrl);
  const serveur = app.listen(0);
  const url = `http://127.0.0.1:${serveur.address().port}/importer`;
  const envoyer = (contenu, nom, type) => {
    const corps = new FormData();
    if (contenu) corps.append("fichier", new Blob([contenu], { type }), nom);
    return fetch(url, { method: "POST", body: corps });
  };
  try {
    const corps = "Le service est fourni par la plateforme aux patients et aux professionnels de santé inscrits. ";
    const fichier = await docx(para("Article 1 – Objet", "Titre1") + para(corps.repeat(2)));
    const ok = await envoyer(fichier, "cgu.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    assert.equal(ok.status, 200);
    assert.match((await ok.json()).contenu_html, /^<h2>Article 1 – Objet<\/h2>/);

    assert.equal((await envoyer(null)).status, 400);
    assert.equal((await envoyer(Buffer.from("x"), "a.png", "image/png")).status, 400);
    const inconnu = await envoyer(Buffer.from("ceci n'est pas un document"), "a.pdf", "application/pdf");
    assert.equal(inconnu.status, 422);
    assert.match((await inconnu.json()).message, /PDF ou Word/);
  } finally {
    serveur.close();
  }
});
