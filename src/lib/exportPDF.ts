import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { reportData, reportRows } from "./export";
import { allAnomalies, completeness, isUnansweredOptIn, missingRequired, moduleStatus, totalIncludedArea } from "./fieldLogic";
import { MODULES } from "./formSchema";
import type { ReleveData } from "./types";

const ink = rgb(0.08, 0.16, 0.26);
const muted = rgb(0.29, 0.36, 0.44);
const accent = rgb(0.03, 0.36, 0.49);
const pale = rgb(0.92, 0.96, 0.97);
const rule = rgb(0.84, 0.88, 0.91);
const margin = 40;
const width = 532;
const bottom = 52;
const size = 10;
const leading = 14;

// Préserve les retours de ligne et coupe aussi les références sans espaces.
function linesOf(value: string, font: PDFFont, pt: number, limit: number) {
  const lines: string[] = [];
  for (const paragraph of value.split(/\r\n?|\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (!word) continue;
      if (line && font.widthOfTextAtSize(line + " " + word, pt) > limit) {
        lines.push(line);
        line = "";
      }
      if (line) line += " ";
      if (font.widthOfTextAtSize(word, pt) <= limit) {
        line += word;
      } else {
        for (const ch of word) {
          if (font.widthOfTextAtSize(line + ch, pt) > limit) {
            lines.push(line);
            line = "";
          }
          line += ch;
        }
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Rapport lettre US, généré en mémoire sans appel à un service d'impression. */
export async function buildPDF(source: ReleveData): Promise<Uint8Array<ArrayBuffer>> {
  const r = reportData(source);
  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(normal.getCharacterSet());
  const clean = (s: string) => Array.from(s.normalize("NFC"), ch =>
    /\s/.test(ch) || supported.has(ch.codePointAt(0)!) ? ch : "?"
  ).join("");
  const ref = clean(r.reference || r.id);
  doc.setTitle("Relevé de bâtiment - " + ref);
  const { done, total } = completeness(source);
  const pending = MODULES.filter(m => isUnansweredOptIn(m, source));
  const missing = MODULES.flatMap(m => moduleStatus(m, source) === "na" ? [] : missingRequired(m, source));
  const anomalies = allAnomalies(r);
  const incomplete = done < total || pending.length || missing.length || anomalies.length;
  let page = doc.addPage([612, 792]);
  let y = 743;
  const draw = (text: string, x: number, baseline: number, pt = size, font = normal, color = ink) => {
    page.drawText(text, { x, y: baseline, size: pt, font, color });
  };
  const short = (text: string, font: PDFFont, pt: number, limit: number) => {
    const lines = linesOf(text, font, pt, limit - 12);
    return lines[0] + (lines.length > 1 ? "…" : "");
  };
  const header = () => {
    draw("RELEVÉ DE BÂTIMENT", margin, 751, 9, bold, accent);
    const title = short(ref, normal, 9, 340);
    draw(title, 572 - normal.widthOfTextAtSize(title, 9), 751, 9, normal, muted);
    page.drawRectangle({ x: margin, y: 739, width, height: 1.5, color: accent });
    y = 722;
  };
  header();
  draw(incomplete ? "Relevé à compléter" : "Relevé de bâtiment", margin, y - 15, 21, bold);
  y -= 36;
  draw(short(clean(String(r.values.adresse || "Adresse non renseignée")), normal, 11, width), margin, y, 11, normal, muted);
  y -= 16;
  page.drawRectangle({ x: margin, y: y - 47, width, height: 47, color: pale });
  const metrics = [
    ["AIRE INCLUSE", totalIncludedArea(r.floors).toLocaleString("fr-CA") + " pi²"],
    ["ÉTAGES", String(r.floors.length)],
    ["PIÈCES", String(r.rooms.length)],
    ["MODULES REMPLIS", done + " / " + total],
  ];
  metrics.forEach(([label, value], i) => {
    const x = margin + 12 + i * 133;
    draw(label, x, y - 15, 8, bold, accent);
    draw(short(value, bold, 13, 116), x, y - 34, 13, bold);
  });
  y -= 61;

  let section = "";
  const newPage = () => {
    page = doc.addPage([612, 792]);
    header();
  };
  const sectionTitle = (continued: boolean) => {
    const suffix = continued ? " (suite)" : "";
    draw(short(section, bold, 12, width - 50) + suffix, margin, y - 11, 12, bold, accent);
    y -= 19;
  };
  function row(group: string, label: string, value: string) {
    const left = linesOf(clean(label), normal, size, 176);
    const right = linesOf(clean(value), normal, size, 329);
    const count = Math.max(left.length, right.length);
    const changed = group !== section;
    // Éviter de fractionner une ligne ordinaire entre deux pages.
    const height = Math.min(count, 12) * leading + 9 + (changed ? 29 : 0);
    const turn = y - height < bottom;
    if (turn) newPage();
    if (changed || turn) {
      if (changed && !turn) y -= 8;
      section = group;
      sectionTitle(!changed);
    }
    for (let i = 0; i < count; i++) {
      if (y - leading - 9 < bottom) {
        newPage();
        sectionTitle(true);
      }
      draw(left[i] ?? "", margin, y - 11, size, normal, muted);
      draw(right[i] ?? "", margin + 192, y - 11);
      y -= leading;
    }
    y -= 5;
    page.drawRectangle({ x: margin, y, width, height: 0.5, color: rule });
    y -= 4;
  }

  if (missing.length) row("À vérifier", "Champs requis", missing.map(f => f.label).join(", "));
  if (pending.length) row("À vérifier", "Questions sans réponse", pending.map(m => m.optIn!.question).join("  "));
  for (const a of anomalies) row("À vérifier", "Pourcentage supérieur à 100 %", a.message);
  for (const [group, label, item, value] of reportRows(r)) {
    if (group === "Relevé") continue;
    row(clean(group), label, [item, value].filter(Boolean).join("  —  ") || "Présent");
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    page.drawRectangle({ x: margin, y: 41, width, height: 0.6, color: rule });
    draw("NotePad   /   " + (incomplete ? "Dossier en cours" : "Saisie complète") +
      "   /   " + clean(String(r.values.date_releve ?? "").slice(0, 10)), margin, 26, 8.5, normal, muted);
    draw(`Page ${i + 1} / ${pages.length}`, 510, 26, 8.5, bold, accent);
  });
  return new Uint8Array(await doc.save());
}
