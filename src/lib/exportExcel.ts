// Remplit le fichier Excel original (modele_releve.xlsm) avec les données du
// relevé, sans rien reconstruire : on modifie les cellules directement dans le
// XML du classeur (JSZip + DOMParser). Styles, cellules fusionnées et macro
// VBA (double-clic = X) sont intégralement préservés — le fichier téléchargé
// reste un .xlsm identique à l'original, mais rempli.

import JSZip from "jszip";
import { reportData, reportRows } from "./export";
import { buildCellWrites } from "./excelMap";
import type { ReleveData } from "./types";

const TEMPLATE_URL = "/modele_releve.xlsm";
// Feuil3 (feuille de relevé) = rId1 → xl/worksheets/sheet1.xml dans le modèle
const SHEET_PATH = "xl/worksheets/sheet1.xml";

function colToIndex(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function splitRef(ref: string): { col: string; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) throw new Error(`Référence de cellule invalide : ${ref}`);
  return { col: m[1], row: Number(m[2]) };
}

/** écrit une valeur dans une cellule du XML de feuille (créée au besoin) */
function setCell(doc: Document, sheetData: Element, ref: string, value: string | number, formula?: string) {
  const ns = doc.documentElement.namespaceURI;
  const { row } = splitRef(ref);

  // trouver / créer la ligne, dans l'ordre
  let rowEl: Element | null = null;
  let insertBefore: Element | null = null;
  for (const el of Array.from(sheetData.children)) {
    const rAttr = Number(el.getAttribute("r"));
    if (rAttr === row) {
      rowEl = el;
      break;
    }
    if (rAttr > row) {
      insertBefore = el;
      break;
    }
  }
  if (!rowEl) {
    rowEl = doc.createElementNS(ns, "row");
    rowEl.setAttribute("r", String(row));
    sheetData.insertBefore(rowEl, insertBefore);
  }

  // trouver / créer la cellule, dans l'ordre des colonnes
  const colIdx = colToIndex(splitRef(ref).col);
  let cell: Element | null = null;
  let cellBefore: Element | null = null;
  for (const el of Array.from(rowEl.children)) {
    const r = el.getAttribute("r");
    if (!r) continue;
    const idx = colToIndex(splitRef(r).col);
    if (r === ref) {
      cell = el;
      break;
    }
    if (idx > colIdx) {
      cellBefore = el;
      break;
    }
  }
  if (!cell) {
    cell = doc.createElementNS(ns, "c");
    cell.setAttribute("r", ref);
    rowEl.insertBefore(cell, cellBefore);
  }

  // remplacer le contenu (on garde l'attribut de style s)
  while (cell.firstChild) cell.removeChild(cell.firstChild);
  if (formula) {
    const f = doc.createElementNS(ns, "f");
    f.textContent = formula;
    cell.appendChild(f);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    cell.removeAttribute("t");
    const v = doc.createElementNS(ns, "v");
    v.textContent = String(value);
    cell.appendChild(v);
  } else {
    cell.setAttribute("t", "inlineStr");
    const is = doc.createElementNS(ns, "is");
    const t = doc.createElementNS(ns, "t");
    t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
    t.textContent = excelText(String(value)).slice(0, 32767);
    is.appendChild(t);
    cell.appendChild(is);
  }
}

function excelText(value: string) {
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/_x([\da-f]{4})_/gi, "_x005F_x$1_");
}

// Le modèle livré utilise les feuilles 11 et 12, et les relations rId1 à rId7.
// L'annexe n'altère ni les emplacements ni les zones d'impression existantes.
async function addDetailSheet(zip: JSZip, workbook: Document, releve: ReleveData) {
  const ns = workbook.documentElement.namespaceURI!;
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const target = "worksheets/detail.xml";
  const sheet = workbook.createElementNS(ns, "sheet");
  sheet.setAttribute("name", "Détail du relevé");
  sheet.setAttribute("sheetId", "13");
  sheet.setAttributeNS(rel, "r:id", "rIdDetail");
  workbook.getElementsByTagName("sheets")[0].appendChild(sheet);

  const serializer = new XMLSerializer();
  const parser = new DOMParser();
  async function append(path: string, name: string, attrs: Record<string, string>) {
    const doc = parser.parseFromString(await zip.file(path)!.async("string"), "application/xml");
    const root = doc.documentElement;
    const child = doc.createElementNS(root.namespaceURI, name);
    for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, value);
    root.appendChild(child);
    zip.file(path, serializer.serializeToString(doc));
  }
  await append("xl/_rels/workbook.xml.rels", "Relationship", {
    Id: "rIdDetail", Type: rel + "/worksheet", Target: target,
  });
  await append("[Content_Types].xml", "Override", {
    PartName: "/xl/" + target,
    ContentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
  });

  const styles = parser.parseFromString(await zip.file("xl/styles.xml")!.async("string"), "application/xml");
  const formats = styles.getElementsByTagName("cellXfs")[0];
  const wrap = formats.children[0].cloneNode(true) as Element;
  wrap.setAttribute("applyAlignment", "1");
  const alignment = styles.createElementNS(ns, "alignment");
  alignment.setAttribute("wrapText", "1");
  alignment.setAttribute("vertical", "top");
  wrap.appendChild(alignment);
  const style = formats.childElementCount;
  formats.appendChild(wrap);
  formats.setAttribute("count", String(style + 1));
  zip.file("xl/styles.xml", serializer.serializeToString(styles));

  const doc = parser.parseFromString(`<worksheet xmlns="${ns}">
    <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
    <cols><col min="1" max="3" width="36" customWidth="1"/><col min="4" max="4" width="65" customWidth="1"/></cols>
    <sheetData/><autoFilter/>
  </worksheet>`, "application/xml");
  const data = doc.getElementsByTagName("sheetData")[0];
  const rows = [["Section", "Champ", "Sous-élément", "Valeur"], ...reportRows(releve)];
  for (const line of rows) {
    // Des notes très longues sont réparties sans couper une paire UTF-16.
    const parts = line.map(value => excelText(value).match(/[\s\S]{1,900}/gu) ?? [""]);
    for (let i = 0; i < Math.max(...parts.map(p => p.length)); i++) {
      const row = doc.createElementNS(ns, "row");
      const n = data.childElementCount + 1;
      row.setAttribute("r", String(n));
      data.appendChild(row);
      parts.forEach((part, j) => {
        const cell = doc.createElementNS(ns, "c");
        cell.setAttribute("r", "ABCD"[j] + n);
        cell.setAttribute("s", String(n === 1 ? 388 : style));
        cell.setAttribute("t", "inlineStr");
        const text = doc.createElementNS(ns, "t");
        text.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
        text.textContent = part[i] ?? (j < 3 && part.length === 1 ? part[0] : "");
        cell.appendChild(doc.createElementNS(ns, "is")).appendChild(text);
        row.appendChild(cell);
      });
    }
  }
  doc.getElementsByTagName("autoFilter")[0].setAttribute("ref", "A1:D" + data.childElementCount);
  zip.file("xl/" + target, serializer.serializeToString(doc));
}

export async function buildExcel(source: ReleveData): Promise<Uint8Array<ArrayBuffer>> {
  const releve = reportData(source);
  const res = await fetch(TEMPLATE_URL);
  if (!res.ok) throw new Error("Modèle Excel introuvable (modele_releve.xlsm)");
  const zip = await JSZip.loadAsync(await res.arrayBuffer());

  // 1. remplir la feuille
  const sheetXml = await zip.file(SHEET_PATH)!.async("string");
  const doc = new DOMParser().parseFromString(sheetXml, "application/xml");
  const sheetData = doc.getElementsByTagName("sheetData")[0] as Element;
  for (const w of buildCellWrites(releve)) {
    setCell(doc, sheetData, w.ref, w.value, w.formula);
  }
  zip.file(SHEET_PATH, new XMLSerializer().serializeToString(doc));

  // 2. forcer le recalcul à l'ouverture (les formules d'en-têtes miroirs, les
  //    sommes d'aires, etc. se mettent à jour)
  const wbXml = await zip.file("xl/workbook.xml")!.async("string");
  const wbDoc = new DOMParser().parseFromString(wbXml, "application/xml");
  let calcPr = wbDoc.getElementsByTagName("calcPr")[0] as Element | undefined;
  if (!calcPr) {
    calcPr = wbDoc.createElementNS(wbDoc.documentElement.namespaceURI, "calcPr");
    wbDoc.documentElement.appendChild(calcPr);
  }
  calcPr.setAttribute("fullCalcOnLoad", "1");
  await addDetailSheet(zip, wbDoc, releve);
  zip.file("xl/workbook.xml", new XMLSerializer().serializeToString(wbDoc));

  return new Uint8Array(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
}
