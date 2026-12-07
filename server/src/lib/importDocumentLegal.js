// src/lib/importDocumentLegal.js
// Import d'un fichier PDF ou Word (.docx) dans un brouillon de document
// légal (CGU, confidentialité) du back-office.
//
// Le résultat n'est JAMAIS publié tel quel : il remplit l'éditeur du
// brouillon, l'administrateur relit puis publie comme d'habitude.
//
//   - Word (.docx) : la structure existe dans le fichier (styles Titre 1,
//     listes…), mammoth la convertit fidèlement en HTML.
//   - PDF : un PDF ne contient que des morceaux de texte positionnés. La
//     structure (titres, paragraphes, listes) est RECONSTRUITE à partir
//     des positions, des tailles de police, du gras et des numérotations
//     usuelles des textes juridiques (« Article 3 », « 2.1 », « a) »…).
//     Les PDF scannés (images, sans texte) sont refusés : il faudrait de
//     l'OCR.
//
// Dans les deux cas, le HTML produit passe par le même nettoyage que
// celui de l'éditeur (htmlDocumentLegal.js).

import { nettoyerHtmlDocumentLegal, texteBrut } from "./htmlDocumentLegal.js";

export const TAILLE_MAX_IMPORT = 10 * 1024 * 1024; // 10 Mo
export const PAGES_MAX_PDF = 200;
const TEXTE_MIN = 80; // en dessous : PDF image (scanné) ou vide

export class ErreurImport extends Error {
  constructor(message) {
    super(message);
    this.name = "ErreurImport";
  }
}

// ─────────────────────────────────────────────────────────────────
// Outils communs
// ─────────────────────────────────────────────────────────────────

const echapper = (t) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Espaces insécables, ligatures et blancs multiples. */
export function normaliserTexte(t) {
  return (t || "")
    .replace(/[   ]/g, " ")
    .replace(/ﬀ/g, "ff").replace(/ﬁ/g, "fi").replace(/ﬂ/g, "fl")
    .replace(/ﬃ/g, "ffi").replace(/ﬄ/g, "ffl")
    .replace(/[​­]/g, "")
    .replace(/\s+/g, " ");
}

/** « CONDITIONS GÉNÉRALES » → « Conditions générales ». */
function casseTitre(t) {
  const lettres = t.replace(/[^\p{L}]/gu, "");
  // Sigle seul (« CGU ») ou texte déjà en casse mixte : inchangé.
  if (!lettres || lettres !== lettres.toLocaleUpperCase("fr") || !/\s/.test(t.trim())) return t;
  const bas = t.toLocaleLowerCase("fr");
  return bas.charAt(0).toLocaleUpperCase("fr") + bas.slice(1);
}

// Puces rencontrées dans les PDF (dont les caractères privés de la
// police Symbol/Wingdings produits par Word).
const RE_PUCE = /^[•▪◦●○■□·►▸➢➤✓✔\-–—*]\s+/;
const RE_NUMERO_LISTE = /^\(?(\d{1,2}|[a-z]|[ivx]{1,4})[.)]\s+/;
const RE_ARTICLE = /^(article|art\.)\s*(\d+|premier|1er|[IVXLC]+)\b/i;
const RE_DIVISION = /^(titre|partie|chapitre|section)\s+(\d+|[IVXLC]+|premier|unique|préliminaire)\b/i;
const RE_NUMERO_TITRE = /^(\d+(?:\.\d+)*)\.?\s+\S/;
const RE_FIN_PHRASE = /[.!?:;»)…]$/;

/**
 * Rang hiérarchique d'un titre d'après son libellé (plus petit = plus
 * haut). null si le libellé n'a pas de numérotation reconnue.
 *   Titre/Partie 0 · Chapitre 1 · Section 2 · Article / « 1. » 3 ·
 *   « 1.1 » 4 · « 1.1.1 » 5
 */
export function rangNumerotation(texte) {
  const div = RE_DIVISION.exec(texte);
  if (div) {
    const mot = div[1].toLowerCase();
    return mot === "chapitre" ? 1 : mot === "section" ? 2 : 0;
  }
  if (RE_ARTICLE.test(texte)) return 3;
  const num = RE_NUMERO_TITRE.exec(texte);
  if (num) return 2 + Math.min(num[1].split(".").length, 3);
  return null;
}

/**
 * Rangs → niveaux h2/h3/h4 : les rangs effectivement utilisés sont
 * resserrés pour que le plus haut devienne h2 (le sommaire du site
 * s'appuie sur les h2).
 */
export function niveauxDepuisRangs(rangs) {
  const distincts = [...new Set(rangs)].sort((a, b) => a - b);
  return rangs.map((r) => 2 + Math.min(distincts.indexOf(r), 2));
}

// ─────────────────────────────────────────────────────────────────
// PDF : morceaux positionnés → lignes
// ─────────────────────────────────────────────────────────────────

const RE_GRAS = /bold|black|heavy|semibold|demibold|demi|-bd\b|,bd\b|extrabold|ultrabold/i;
const RE_ITALIQUE = /italic|oblique|-it\b|,it\b/i;

/**
 * Regroupe les morceaux de texte d'une page en lignes (même ordonnée),
 * triées de haut en bas puis de gauche à droite.
 *
 * @param {Array<{t:string,x:number,y:number,largeur:number,taille:number,gras?:boolean,italique?:boolean}>} morceaux
 * @returns {Array<{texte,segments,x,xFin,y,taille,gras}>}
 */
export function lignesDepuisMorceaux(morceaux) {
  const utiles = morceaux
    .filter((m) => m.t && m.t.trim() && m.taille > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const groupes = [];
  for (const m of utiles) {
    const g = groupes[groupes.length - 1];
    if (g && Math.abs(g.y - m.y) <= Math.max(g.taille, m.taille) * 0.45) {
      g.morceaux.push(m);
      g.taille = Math.max(g.taille, m.taille);
    } else {
      groupes.push({ y: m.y, taille: m.taille, morceaux: [m] });
    }
  }

  return groupes.map((g) => {
    const ms = g.morceaux.sort((a, b) => a.x - b.x);
    const segments = [];
    let fin = null;
    let poids = 0;
    let poidsGras = 0;
    const tailles = new Map();
    for (const m of ms) {
      let t = normaliserTexte(m.t);
      const prec = segments.at(-1);
      // Espace déduit de l'écart, placé côté texte sans style (hors <strong>).
      if (prec && fin !== null && m.x - fin > m.taille * 0.18 && !/\s$/.test(prec.t) && !/^\s/.test(t)) {
        if ((prec.gras || prec.italique) && !m.gras && !m.italique) t = " " + t;
        else prec.t += " ";
      }
      if (prec && prec.gras === !!m.gras && prec.italique === !!m.italique) prec.t += t;
      else segments.push({ t, gras: !!m.gras, italique: !!m.italique });
      fin = m.x + m.largeur;
      const n = m.t.replace(/\s/g, "").length;
      poids += n;
      if (m.gras) poidsGras += n;
      const cle = Math.round(m.taille * 2) / 2;
      tailles.set(cle, (tailles.get(cle) || 0) + n);
    }
    if (segments.length) {
      segments[0].t = segments[0].t.replace(/^\s+/, "");
      segments[segments.length - 1].t = segments[segments.length - 1].t.replace(/\s+$/, "");
    }
    const taille = [...tailles.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return {
      texte: segments.map((s) => s.t).join(""),
      segments,
      x: ms[0].x,
      xFin: Math.max(...ms.map((m) => m.x + m.largeur)),
      y: g.y,
      taille,
      gras: poids > 0 && poidsGras / poids >= 0.9,
    };
  });
}

// ─────────────────────────────────────────────────────────────────
// PDF : lignes → HTML structuré
// ─────────────────────────────────────────────────────────────────

const RE_NUMERO_PAGE = /^(page\s*)?#(\s*(\/|sur|of|de)\s*#)?$|^[-–—]\s*#\s*[-–—]$/i;

/** Retire en-têtes et pieds de page répétés, et numéros de page. */
function retirerEntetesPieds(pages) {
  const cle = (l) => l.texte.replace(/\d+/g, "#").trim().toLowerCase();
  const dansMarge = (l, p) => l.y > p.hauteur * 0.9 || l.y < p.hauteur * 0.1;
  const occurrences = new Map();
  for (const p of pages) {
    const vues = new Set(p.lignes.filter((l) => dansMarge(l, p)).map(cle));
    for (const k of vues) occurrences.set(k, (occurrences.get(k) || 0) + 1);
  }
  const seuil = Math.max(2, Math.ceil(pages.length * 0.5));
  let retirees = 0;
  for (const p of pages) {
    p.lignes = p.lignes.filter((l) => {
      if (!dansMarge(l, p)) return true;
      const k = cle(l);
      const aRetirer = RE_NUMERO_PAGE.test(k) || (pages.length >= 2 && occurrences.get(k) >= seuil);
      if (aRetirer) retirees += 1;
      return !aRetirer;
    });
  }
  return retirees;
}

function mode(valeurs) {
  const n = new Map();
  for (const [v, poids] of valeurs) n.set(v, (n.get(v) || 0) + poids);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function mediane(valeurs) {
  if (!valeurs.length) return null;
  const s = [...valeurs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function htmlSegments(segments, { sansStyle = false } = {}) {
  return segments
    .map((s) => {
      let h = echapper(s.t);
      if (sansStyle || !s.t.trim()) return h;
      if (s.italique) h = `<em>${h}</em>`;
      if (s.gras) h = `<strong>${h}</strong>`;
      return h;
    })
    .join("")
    .replace(/<\/strong><strong>/g, "")
    .replace(/<\/em><em>/g, "");
}

/** Ajoute les segments d'une ligne à un bloc (espace ou trait d'union). */
function ajouterLigne(bloc, ligne) {
  const dernier = bloc.segments.at(-1);
  if (dernier && !/-$/.test(dernier.t)) {
    // Espace porté par le segment précédent, pour ne pas ouvrir de balise vide.
    dernier.t += " ";
  }
  bloc.segments.push(...ligne.segments.map((s) => ({ ...s })));
  bloc.lignes.push(ligne);
}

/**
 * Reconstruit la structure d'un document à partir de ses lignes.
 *
 * @param {Array<{hauteur:number, lignes:Array}>} pages
 * @returns {{ titre: string|null, html: string, nbTitres: number, entetesRetires: number }}
 */
export function structurerPages(pages) {
  const entetesRetires = retirerEntetesPieds(pages);
  const toutes = pages.flatMap((p, i) => p.lignes.map((l) => ({ ...l, page: i })));
  if (!toutes.length) return { titre: null, html: "", nbTitres: 0, entetesRetires };

  // Mesures du corps de texte.
  const corps = mode(toutes.map((l) => [l.taille, l.texte.length]));
  const lignesCorps = toutes.filter((l) => Math.abs(l.taille - corps) < 0.6);
  // Marge gauche : 10e centile des débuts de ligne (les alinéas et listes
  // en retrait ne doivent pas la décaler).
  const debuts = lignesCorps.map((l) => l.x).sort((a, b) => a - b);
  const marge = debuts[Math.floor(debuts.length * 0.1)];
  const finsCorps = lignesCorps.map((l) => l.xFin).sort((a, b) => a - b);
  const bordDroit = finsCorps[Math.floor(finsCorps.length * 0.9)] ?? Math.max(...toutes.map((l) => l.xFin));
  const largeur = Math.max(bordDroit - marge, 1);
  const ecarts = [];
  for (let i = 1; i < toutes.length; i += 1) {
    const a = toutes[i - 1];
    const b = toutes[i];
    if (a.page === b.page && Math.abs(a.taille - corps) < 0.6 && Math.abs(b.taille - corps) < 0.6) {
      const d = a.y - b.y;
      if (d > 0 && d < corps * 2.2) ecarts.push(d);
    }
  }
  const interligne = mediane(ecarts) || corps * 1.2;

  const ligneCourte = (l) => l.xFin < bordDroit - largeur * 0.12;
  const plusGrand = (l) => l.taille >= corps * 1.12;
  const enRetrait = (l) => l.x > marge + 12;
  // Ligne centrée : marges gauche et droite comparables et marquées.
  const centree = (l) => {
    const g = l.x - marge;
    const d = bordDroit - l.xFin;
    return g > largeur * 0.04 && d > largeur * 0.04 && Math.abs(g - d) < largeur * 0.06;
  };

  // Titre du document : la ou les premières lignes, nettement plus
  // grandes que tout le reste, en tête de la première page.
  let titre = null;
  const tailleMax = Math.max(...toutes.map((l) => l.taille));
  if (tailleMax >= corps * 1.25 && toutes[0].page === 0 && toutes[0].taille === tailleMax) {
    const lignesTitre = [];
    while (toutes.length && toutes[0].page === 0 && toutes[0].taille === tailleMax && lignesTitre.length < 3) {
      lignesTitre.push(toutes.shift());
    }
    titre = casseTitre(lignesTitre.map((l) => l.texte).join(" ").trim()).slice(0, 200) || null;
  } else if (
    toutes[0].page === 0 &&
    (toutes[0].gras || plusGrand(toutes[0])) &&
    centree(toutes[0]) &&
    rangNumerotation(toutes[0].texte) === null &&
    toutes[0].texte.length <= 150
  ) {
    // Titre centré en gras, de la taille du texte.
    titre = casseTitre(toutes.shift().texte.trim()).slice(0, 200) || null;
  }

  // Débuts de bloc : écart vertical, ligne précédente courte, saut de page
  // après une phrase terminée, changement de taille.
  for (let i = 0; i < toutes.length; i += 1) {
    const l = toutes[i];
    const p = toutes[i - 1];
    if (!p) { l.debut = true; continue; }
    if (p.page !== l.page) {
      // Saut de page : le paragraphe continue si la dernière ligne était pleine.
      l.debut = ligneCourte(p) || Math.abs(p.taille - l.taille) > 0.6 || p.gras !== l.gras;
      continue;
    }
    l.debut =
      p.y - l.y > Math.max(interligne, p.taille, l.taille) * 1.35 ||
      ligneCourte(p) ||
      (enRetrait(l) && !enRetrait(p)) || // alinéa
      Math.abs(p.taille - l.taille) > 0.6 ||
      (p.gras !== l.gras && (p.gras ? ligneCourte(p) || !RE_FIN_PHRASE.test(p.texte) : true));
  }

  // Titres.
  const estTitre = (l) => {
    if (!l.debut || l.texte.length > 160 || /[,;]$/.test(l.texte)) return false;
    if (RE_PUCE.test(l.texte)) return false;
    // Ligne courte centrée sans chiffre (« Préambule ») : intertitre.
    const fort = l.gras || plusGrand(l) || (centree(l) && l.texte.length <= 60 && !/[\d.]/.test(l.texte));
    const rang = rangNumerotation(l.texte);
    if (rang !== null) {
      // « Article 3 … » sans mise en valeur : accepté si la ligne est
      // courte et seule (ce n'est pas le début d'une phrase du texte).
      if (fort) return true;
      if (rang <= 3 && !/^\d/.test(l.texte)) return l.texte.length < 90 && ligneCourte(l);
      return false;
    }
    const lettres = l.texte.replace(/[^\p{L}]/gu, "");
    const majuscules = lettres.length >= 4 && lettres === lettres.toLocaleUpperCase("fr") && l.texte.length <= 100;
    if (!fort && !majuscules) return false;
    if (l.texte.length > 120) return false;
    // Une phrase en gras qui se poursuit (pas de fin) reste du texte.
    if (/\.$/.test(l.texte) && l.texte.length > 60) return false;
    return true;
  };

  const blocs = [];
  for (let i = 0; i < toutes.length; i += 1) {
    const l = toutes[i];
    const bloc = blocs.at(-1);

    if (estTitre(l)) {
      const t = { type: "titre", lignes: [l], segments: l.segments.map((s) => ({ ...s })), rang: rangNumerotation(l.texte), ligne: l };
      // Titre sur plusieurs lignes : même style, rapproché, pas de nouvelle numérotation.
      while (
        toutes[i + 1] &&
        toutes[i + 1].page === l.page &&
        !RE_FIN_PHRASE.test(t.lignes.at(-1).texte) &&
        toutes[i + 1].gras === l.gras &&
        Math.abs(toutes[i + 1].taille - l.taille) < 0.6 &&
        (l.gras || plusGrand(l)) &&
        t.lignes.at(-1).y - toutes[i + 1].y <= Math.max(interligne, l.taille) * 1.35 &&
        rangNumerotation(toutes[i + 1].texte) === null &&
        !RE_PUCE.test(toutes[i + 1].texte)
      ) {
        i += 1;
        ajouterLigne(t, toutes[i]);
      }
      blocs.push(t);
      continue;
    }

    const puce = RE_PUCE.exec(l.texte);
    const numero = !puce && RE_NUMERO_LISTE.exec(l.texte);
    if (puce || numero) {
      const marqueur = (puce || numero)[0];
      const ligne = { ...l, segments: retirerPrefixe(l.segments, marqueur.length) };
      const item = { type: "item", liste: puce ? "ul" : "ol", lignes: [], segments: [], x: l.x, numero: numero ? numero[1] : null };
      ajouterLigne(item, ligne);
      blocs.push(item);
      continue;
    }

    if (!l.debut && bloc && (bloc.type === "para" || bloc.type === "item")) {
      ajouterLigne(bloc, l);
      continue;
    }

    const para = { type: "para", lignes: [], segments: [] };
    ajouterLigne(para, l);
    blocs.push(para);
  }

  // Paragraphes entièrement en retrait (toutes leurs lignes, pas un simple
  // alinéa) et sans puce, car dessinée et non textuelle : une suite d'au
  // moins deux, ou un seul après « : », devient une liste.
  for (const b of blocs) {
    if (b.type === "para") b.retrait = b.lignes.every(enRetrait);
  }
  for (let i = 0; i < blocs.length; i += 1) {
    if (blocs[i].type !== "para" || !blocs[i].retrait) continue;
    let j = i;
    while (blocs[j + 1]?.type === "para" && blocs[j + 1].retrait) j += 1;
    const avant = blocs[i - 1];
    const apresDeuxPoints = avant?.type === "para" && /:$/.test(avant.segments.map((s) => s.t).join("").trim());
    if (j > i || apresDeuxPoints) {
      for (let k = i; k <= j; k += 1) Object.assign(blocs[k], { type: "item", liste: "ul" });
    }
    i = j;
  }

  // Rangs des titres sans numérotation : celui d'un titre numéroté de même
  // style s'il en existe un, sinon selon la taille.
  const titres = blocs.filter((b) => b.type === "titre");
  const styleDe = (l) => `${Math.round(l.taille * 2) / 2}|${l.gras}`;
  const rangParStyle = new Map();
  for (const t of titres) {
    if (t.rang !== null && !rangParStyle.has(styleDe(t.ligne))) rangParStyle.set(styleDe(t.ligne), t.rang);
  }
  for (const t of titres) {
    if (t.rang === null) {
      t.rang = rangParStyle.get(styleDe(t.ligne)) ?? (plusGrand(t.ligne) ? 3 - (t.ligne.taille - corps) / 100 : 4.5);
    }
  }
  const niveaux = niveauxDepuisRangs(titres.map((t) => t.rang));
  titres.forEach((t, i) => { t.niveau = niveaux[i]; });

  // HTML.
  const morceaux = [];
  for (let i = 0; i < blocs.length; i += 1) {
    const b = blocs[i];
    if (b.type === "titre") {
      morceaux.push(`<h${b.niveau}>${htmlSegments(b.segments, { sansStyle: true })}</h${b.niveau}>`);
    } else if (b.type === "para") {
      morceaux.push(`<p>${htmlSegments(b.segments)}</p>`);
    } else {
      const type = b.liste;
      const items = [];
      let j = i;
      while (blocs[j]?.type === "item" && blocs[j].liste === type) {
        items.push(`<li>${htmlSegments(blocs[j].segments)}</li>`);
        j += 1;
      }
      const depart = type === "ol" && /^\d+$/.test(b.numero || "") && b.numero !== "1" ? ` start="${Number(b.numero)}"` : "";
      morceaux.push(`<${type}${depart}>${items.join("")}</${type}>`);
      i = j - 1;
    }
  }

  return { titre, html: morceaux.join("\n"), nbTitres: titres.length, entetesRetires };
}

/** Retire les n premiers caractères (marqueur de liste) des segments. */
function retirerPrefixe(segments, n) {
  const res = [];
  let reste = n;
  for (const s of segments) {
    if (reste >= s.t.length) { reste -= s.t.length; continue; }
    res.push({ ...s, t: s.t.slice(reste) });
    reste = 0;
  }
  return res;
}

// ─────────────────────────────────────────────────────────────────
// PDF : lecture du fichier
// ─────────────────────────────────────────────────────────────────

async function lirePdf(buffer) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let doc;
  const tache = getDocument({
      data: new Uint8Array(buffer),
      verbosity: 0,
      isEvalSupported: false, // pas d'évaluation de code venant du fichier
      fontExtraProperties: true, // nom réel des polices (détection du gras)
      disableFontFace: true,
      useSystemFonts: false,
      stopAtErrors: false,
  });
  try {
    doc = await tache.promise;
  } catch (err) {
    await tache.destroy().catch(() => {});
    if (err?.name === "PasswordException") {
      throw new ErreurImport("Ce PDF est protégé par un mot de passe : retirez la protection puis réessayez.");
    }
    throw new ErreurImport("Ce fichier PDF est illisible ou endommagé.");
  }

  try {
    if (doc.numPages > PAGES_MAX_PDF) {
      throw new ErreurImport(`Ce PDF compte ${doc.numPages} pages : ${PAGES_MAX_PDF} au maximum.`);
    }
    const pages = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const { height } = page.getViewport({ scale: 1 });
      const contenu = await page.getTextContent();
      // Les polices ne sont résolues qu'après lecture des opérations.
      await page.getOperatorList();
      const polices = new Map();
      const police = (id) => {
        if (!polices.has(id)) {
          let nom = "";
          try { nom = page.commonObjs.get(id)?.name || ""; } catch { /* police non chargée */ }
          polices.set(id, nom + " " + (contenu.styles[id]?.fontFamily || ""));
        }
        return polices.get(id);
      };
      const morceaux = [];
      for (const it of contenu.items) {
        if (!it.str || !it.transform) continue;
        const [a, b, c, d, x, y] = it.transform;
        if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01) continue; // texte pivoté
        const nom = police(it.fontName);
        morceaux.push({
          t: it.str,
          x,
          y,
          largeur: it.width,
          taille: it.height || Math.hypot(c, d) || Math.abs(a),
          gras: RE_GRAS.test(nom),
          italique: RE_ITALIQUE.test(nom),
        });
      }
      pages.push({ hauteur: height, lignes: lignesDepuisMorceaux(morceaux) });
      page.cleanup();
    }
    return pages;
  } finally {
    await tache.destroy();
  }
}

// ─────────────────────────────────────────────────────────────────
// Word (.docx)
// ─────────────────────────────────────────────────────────────────

const STYLES_WORD = [
  "p[style-name='Title'] => h1:fresh",
  "p[style-name='Titre'] => h1:fresh",
  "p[style-name='Subtitle'] => p:fresh",
  "p[style-name='Sous-titre'] => p:fresh",
  "p[style-name='Heading 1'] => h2:fresh",
  "p[style-name='Titre 1'] => h2:fresh",
  "p[style-name='Heading 2'] => h3:fresh",
  "p[style-name='Titre 2'] => h3:fresh",
  "p[style-name='Heading 3'] => h4:fresh",
  "p[style-name='Titre 3'] => h4:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  "p[style-name='Titre 4'] => h4:fresh",
  "p[style-name='Heading 5'] => h4:fresh",
  "p[style-name='Heading 6'] => h4:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Citation'] => blockquote > p:fresh",
];

const decoderEntites = (t) =>
  t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/**
 * Remet en forme le HTML issu de Word : titre du document, titres faits
 * « à la main » (paragraphe tout en gras) quand le fichier n'utilise pas
 * les styles Titre 1/2/3, niveaux resserrés pour commencer à h2.
 */
export function structurerHtmlWord(html) {
  let titre = null;
  let h = html.replace(/<h1>([\s\S]*?)<\/h1>/, (_, contenu) => {
    titre = casseTitre(normaliserTexte(decoderEntites(contenu.replace(/<[^>]+>/g, ""))).trim()) || null;
    return "";
  });
  h = h.replace(/<h1>/g, "<h2>").replace(/<\/h1>/g, "</h2>").replace(/ {2,}/g, " ");

  // Sans style « Titre » : un premier paragraphe en gras (ou un premier
  // titre) non numéroté, suivi de titres numérotés, est le titre du document.
  if (!titre) {
    const premier = /^\s*(?:<p><strong>([^<]{2,200})<\/strong><\/p>|<h2>([^<]{2,200})<\/h2>)/.exec(h);
    const texte = premier && normaliserTexte(decoderEntites(premier[1] ?? premier[2])).trim();
    const suiteNumerotee = premier && [...h.slice(premier[0].length).matchAll(/<(?:h[2-4]|p)>(?:<strong>)?([^<]{2,160})</g)]
      .slice(0, 3)
      .some((m) => rangNumerotation(normaliserTexte(decoderEntites(m[1])).trim()) !== null);
    if (texte && rangNumerotation(texte) === null && suiteNumerotee) {
      titre = casseTitre(texte);
      h = h.slice(premier[0].length);
    }
  }

  if (!/<h[2-4][\s>]/.test(h)) {
    // Paragraphes entièrement en gras, courts : titres probables.
    const re = /<p>(?:<strong>)([^<]{2,160})<\/strong><\/p>/g;
    const candidats = [...h.matchAll(re)].filter((m) => {
      const t = normaliserTexte(decoderEntites(m[1])).trim();
      return t && !/[,;]$/.test(t) && !(/\.$/.test(t) && t.length > 60);
    });
    if (candidats.length) {
      const rangs = candidats.map((m) => rangNumerotation(normaliserTexte(decoderEntites(m[1])).trim()) ?? 3);
      const niveaux = niveauxDepuisRangs(rangs);
      const remplacements = new Map(candidats.map((m, i) => [m.index, `<h${niveaux[i]}>${m[1]}</h${niveaux[i]}>`]));
      h = h.replace(re, (tout, _c, index) => remplacements.get(index) ?? tout);
    }
  } else if (!/<h2[\s>]/.test(h)) {
    // Le document commence ses titres au niveau 2 ou 3 de Word.
    const decalage = /<h3[\s>]/.test(h) ? 1 : 2;
    h = h.replace(/<(\/?)h([34])>/g, (_, f, n) => `<${f}h${Math.max(2, Number(n) - decalage)}>`);
  }
  return { titre, html: h };
}

async function lireWord(buffer) {
  const mammoth = (await import("mammoth")).default;
  let resultat;
  try {
    resultat = await mammoth.convertToHtml(
      { buffer },
      {
        styleMap: STYLES_WORD,
        includeDefaultStyleMap: true,
        // Les images ne sont pas reprises (balises non autorisées).
        convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: "" })),
      }
    );
  } catch {
    throw new ErreurImport("Ce fichier Word est illisible ou endommagé (seul le format .docx est accepté).");
  }
  return resultat.value || "";
}

// ─────────────────────────────────────────────────────────────────
// Point d'entrée
// ─────────────────────────────────────────────────────────────────

const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** « pdf », « docx » ou null d'après la signature du fichier et son nom. */
export function formatFichier(buffer, nomFichier = "") {
  if (buffer.subarray(0, 1024).includes(Buffer.from("%PDF-"))) return "pdf";
  const zip = buffer[0] === 0x50 && buffer[1] === 0x4b; // « PK » : archive (docx)
  if (zip && /\.docx$/i.test(nomFichier)) return "docx";
  if (zip && buffer.includes(Buffer.from("word/document.xml"))) return "docx";
  return null;
}

/**
 * Convertit un fichier PDF ou .docx en HTML de document légal.
 *
 * @returns {Promise<{ format, titre, contenu_html, avertissements: string[] }>}
 */
export async function importerFichierDocumentLegal(buffer, nomFichier = "") {
  const format = formatFichier(buffer, nomFichier);
  if (!format) {
    if (/\.doc$/i.test(nomFichier)) {
      throw new ErreurImport("L'ancien format Word (.doc) n'est pas pris en charge : enregistrez le fichier en .docx ou en PDF.");
    }
    throw new ErreurImport("Format non pris en charge : importez un fichier PDF ou Word (.docx).");
  }

  const avertissements = [];
  let titre;
  let brut;
  if (format === "pdf") {
    const pages = await lirePdf(buffer);
    const r = structurerPages(pages);
    titre = r.titre;
    brut = r.html;
    if (texteBrut(brut).length < TEXTE_MIN) {
      throw new ErreurImport(
        "Ce PDF ne contient pas de texte (document scanné ou image). Importez la version Word, ou un PDF exporté depuis un traitement de texte."
      );
    }
    avertissements.push("PDF : la mise en page a été reconstruite automatiquement. Relisez les titres, listes et paragraphes avant de publier.");
    if (r.entetesRetires) avertissements.push(`${r.entetesRetires} ligne(s) d'en-tête, de pied de page ou de numéro de page retirée(s).`);
  } else {
    const html = await lireWord(buffer);
    if (/<table[\s>]/.test(html)) {
      avertissements.push("Le document contient des tableaux : ils ne sont pas pris en charge, leur texte a été mis à plat. Vérifiez ces passages.");
    }
    const r = structurerHtmlWord(html);
    titre = r.titre;
    brut = r.html;
    if (texteBrut(brut).length < TEXTE_MIN) {
      throw new ErreurImport("Ce fichier Word ne contient pas (ou presque pas) de texte.");
    }
  }

  const contenu_html = nettoyerHtmlDocumentLegal(brut);
  if (!/<h2[\s>]/.test(contenu_html)) {
    avertissements.push("Aucun titre d'article n'a été reconnu : sélectionnez chaque titre et cliquez sur « Article » dans la barre d'outils.");
  }
  return { format, titre, contenu_html, avertissements };
}
