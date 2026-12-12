// Les formats de lecture partagent les mêmes lignes. La sauvegarde conserve
// aussi les réponses masquées, pour une reprise sans perte.
import { isVisible, moduleStatus, totalIncludedArea } from "./fieldLogic";
import { MODULES, getRoomSchema } from "./formSchema";
import type {
  DimsItem,
  FieldValue,
  FormField,
  MeasureValue,
  QuantityItem,
  ReleveData,
} from "./types";

export function download(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari peut démarrer la lecture après le retour du gestionnaire de clic.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function safeName(releve: ReleveData): string {
  return (releve.reference || releve.id).replace(/[^\w.-]+/g, "_").slice(0, 100);
}

export function exportJSON(releve: ReleveData) {
  download(`releve_${safeName(releve)}.json`, new Blob([JSON.stringify(releve, null, 2)], { type: "application/json" }));
}

// --- CSV -------------------------------------------------------------------

function csvEscape(v: unknown): string {
  const raw = v === undefined || v === null ? "" : String(v);
  const s = /^\s*[=+@-]/.test(raw) ? "'" + raw : raw;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export type Row = [string, string, string, string]; // section, champ, sous-élément, valeur

function flattenFieldValue(field: FormField, value: unknown, rows: Row[], sectionTitle: string) {
  if (value === undefined || value === null || value === "" || value === false) return;
  switch (field.type) {
    case "quantity-list": {
      const items = value as Record<string, QuantityItem>;
      for (const [opt, item] of Object.entries(items)) {
        if (!item?.checked) continue;
        const parts = [item.quantity, item.note].filter(Boolean).join(" — ");
        rows.push([sectionTitle, field.label, opt, parts || "présent"]);
      }
      break;
    }
    case "dims-list": {
      const items = value as Record<string, DimsItem>;
      for (const [opt, item] of Object.entries(items)) {
        if (!item?.checked) continue;
        const parts = [
          item.length && `L: ${item.length}`,
          item.width && `l: ${item.width}`,
          item.area && `aire: ${item.area}`,
          item.note,
        ]
          .filter(Boolean)
          .join(", ");
        rows.push([sectionTitle, field.label, opt, parts || "présent"]);
      }
      break;
    }
    case "percentage-group": {
      const pct = value as Record<string, number>;
      for (const [opt, p] of Object.entries(pct)) {
        if (p === undefined || p === null) continue;
        rows.push([sectionTitle, field.label, opt, `${p} %`]);
      }
      break;
    }
    case "measure": {
      const m = value as MeasureValue;
      if (!m.value && !m.reference) return;
      rows.push([
        sectionTitle,
        field.label,
        "",
        [m.value && `${m.value} ${m.unit ?? ""}`.trim(), m.reference && `réf.: ${m.reference}`]
          .filter(Boolean)
          .join(" — "),
      ]);
      break;
    }
    case "checkbox-group": {
      const arr = value as string[];
      if (arr.length) rows.push([sectionTitle, field.label, "", arr.join("; ")]);
      break;
    }
    case "checkbox":
      rows.push([sectionTitle, field.label, "", "oui"]);
      break;
    default:
      rows.push([sectionTitle, field.label, "", [String(value), field.unit].filter(Boolean).join(" ")]);
  }
}

function visibleValues(fields: FormField[], source: Record<string, FieldValue>) {
  const values = { ...source };
  for (const f of fields) {
    if (!isVisible(f, source)) delete values[f.id];
    const choice = values[f.id];
    if (choice !== "Autre" && !(Array.isArray(choice) && choice.includes("Autre"))) {
      delete values[f.id + "__autre"];
    }
  }
  return values;
}

/** Un « non » ne doit pas réintroduire des données d'une ancienne réponse. */
export function reportData(source: ReleveData): ReleveData {
  const values = visibleValues(MODULES.flatMap(m => m.fields ?? []), source.values);
  for (const m of MODULES) {
    if (moduleStatus(m, source) !== "na") continue;
    for (const f of m.fields ?? []) {
      delete values[f.id];
      delete values[f.id + "__autre"];
    }
    if (m.optIn && values[m.optIn.fieldId] !== "non") delete values[m.optIn.fieldId];
  }
  const activeFloors = new Set(source.floors.map(f => f.id));
  const matrices = Object.fromEntries(Object.entries(source.matrices).map(([id, floors]) => [
    id, Object.fromEntries(Object.entries(floors).filter(([floorId]) => activeFloors.has(floorId))),
  ]));
  return { ...source, values, matrices };
}

export function reportRows(releve: ReleveData): Row[] {
  const rows: Row[] = [];
  rows.push(["Relevé", "Référence", "", releve.reference || releve.id]);
  rows.push(["Relevé", "Dernière modification", "", releve.updatedAt]);

  rows.push(["Relevé", "Aire incluse", "", totalIncludedArea(releve.floors).toLocaleString("fr-CA") + " pi²"]);

  const floorLabel = (floorId: string) =>
    releve.floors.find((f) => f.id === floorId)?.label || "Étage non attribué";

  for (const section of MODULES) {
    if (section.optIn) {
      const { fieldId, question } = section.optIn;
      if (releve.values[fieldId]) rows.push([section.title, question, "", String(releve.values[fieldId])]);
    }
    for (const field of section.fields ?? []) {
      flattenFieldValue(field, releve.values[field.id], rows, section.title);
      const autre = releve.values[`${field.id}__autre`];
      if (autre) rows.push([section.title, `${field.label} — autre`, "", String(autre)]);
    }
    for (const matrix of section.matrices ?? []) {
      const perFloor = releve.matrices[matrix.id] ?? {};
      for (const [floorId, opts] of Object.entries(perFloor)) {
        for (const [opt, pct] of Object.entries(opts)) {
          rows.push([section.title, matrix.title, `${floorLabel(floorId)} — ${opt}`, `${pct} %`]);
        }
      }
    }
  }

  for (const f of releve.floors) {
    rows.push([
      "Dimensions — étages",
      f.label,
      "",
      [
        f.area !== undefined && `aire: ${f.area} pi²`,
        f.perimeter !== undefined && `périmètre: ${f.perimeter} pi`,
        f.height !== undefined && `hauteur: ${f.height} pi`,
        f.included ? "incluse dans l'aire totale" : "exclue de l'aire totale",
      ]
        .filter(Boolean)
        .join(", "),
    ]);
  }

  for (const [index, room] of releve.rooms.entries()) {
    const schema = getRoomSchema(room.type);
    const base = `Pièce ${index + 1} — ${room.label || schema?.label || room.type}`;
    rows.push([
      base,
      "Général",
      "",
      [
        schema?.label && `type: ${schema.label}`,
        room.floorId && `étage: ${floorLabel(room.floorId)}`,
        room.width !== undefined && `largeur: ${room.width} pi`,
        room.depth !== undefined && `profondeur: ${room.depth} pi`,
        room.area !== undefined && `aire: ${room.area} pi²`,
      ]
        .filter(Boolean)
        .join(", "),
    ]);
    if (room.floorFinishes.length) rows.push([base, "Revêtement plancher", "", room.floorFinishes.join("; ")]);
    if (room.wallFinishes.length) rows.push([base, "Revêtement murs", "", room.wallFinishes.join("; ")]);
    if (room.ceilingFinishes.length) rows.push([base, "Revêtement plafond", "", room.ceilingFinishes.join("; ")]);
    if (room.notes) rows.push([base, "Notes", "", room.notes]);
    const specific = visibleValues(schema?.fields ?? [], room.specific as Record<string, FieldValue>);
    for (const field of schema?.fields ?? []) {
      flattenFieldValue(field, specific[field.id], rows, base);
      const autre = specific[`${field.id}__autre`];
      if (autre) rows.push([base, `${field.label} — autre`, "", String(autre)]);
    }
  }

  for (const r of releve.renovations) {
    rows.push([
      "Rénovations",
      r.type,
      r.year ?? "",
      [r.description, r.notes].filter(Boolean).join(" — "),
    ]);
  }

  return rows;
}

export function toCSV(releve: ReleveData): string {
  const rows = reportRows(reportData(releve));
  const header = "Section,Champ,Sous-élément,Valeur";
  return [header, ...rows.map((r) => r.map(csvEscape).join(","))].join("\n");
}

export function exportCSV(releve: ReleveData) {
  // BOM pour qu'Excel reconnaisse l'UTF-8 (accents français)
  download(`releve_${safeName(releve)}.csv`, new Blob(["\uFEFF", toCSV(releve)], { type: "text/csv;charset=utf-8" }));
}
