import JSZip from "jszip";
import { z } from "zod";
import { MODULES, ROOM_SCHEMAS } from "./formSchema";
import { FLOOR_TYPES, type FormField, type ReleveData } from "./types";

const id = z.string().min(1).max(200).refine(s => !Object.hasOwn(Object.prototype, s));
const text = z.string();
const optText = text.optional();
const number = z.number().finite();
const percentages = z.record(id, number);
const answer = z.enum(["oui", "non"]);
const item = z.object({
  checked: z.boolean(), quantity: optText, note: optText,
  length: optText, width: optText, area: optText,
});

function fieldSchema(field: FormField) {
  switch (field.type) {
    case "number": return number;
    case "yesno": return answer;
    case "checkbox": return z.boolean();
    case "checkbox-group": return z.array(text);
    case "quantity-list":
    case "dims-list": return z.record(id, item);
    case "measure": return z.object({ value: optText, unit: optText, reference: optText });
    case "percentage-group": return percentages;
    default: return text;
  }
}

function fieldsOf(fields: FormField[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) {
    shape[f.id] = fieldSchema(f).optional();
    shape[f.id + "__autre"] = optText;
  }
  return shape;
}

const fields = fieldsOf(MODULES.flatMap(m => m.fields ?? []));
for (const m of MODULES) {
  if (m.optIn) fields[m.optIn.fieldId] = answer.optional();
  fields["module_na_" + m.id] = answer.optional();
  fields["module_force_" + m.id] = answer.optional();
}
const specifics = new Map(ROOM_SCHEMAS.map(room => [room.id, z.object(fieldsOf(room.fields))]));

function distinct(rows: { id: string }[]) {
  return new Set(rows.map(r => r.id)).size === rows.length;
}

const schema = z.object({
  id, reference: text, createdAt: z.iso.datetime({ offset: true }), updatedAt: z.iso.datetime({ offset: true }),
  values: z.object(fields),
  importedAt: z.iso.datetime({ offset: true }).optional(),
  floors: z.array(z.object({
    id, type: z.enum(FLOOR_TYPES), label: text, included: z.boolean(),
    area: number.optional(), height: number.optional(), perimeter: number.optional(),
  })).refine(distinct),
  rooms: z.array(z.object({
    id, type: id, label: text, floorId: id.optional(), notes: optText,
    area: number.optional(), width: number.optional(), depth: number.optional(),
    floorFinishes: z.array(text), wallFinishes: z.array(text), ceilingFinishes: z.array(text),
    specific: z.record(id, z.unknown()),
  }).refine(r => specifics.get(r.type)?.safeParse(r.specific).success === true)).refine(distinct),
  renovations: z.array(z.object({
    id, type: text, description: optText, year: optText, notes: optText,
  })).refine(distinct),
  matrices: z.record(id, z.record(id, percentages)),
});

// Le JSON ne contient pas de médias. Limiter aussi la taille après décompression.
const maxSize = 10 * 1024 * 1024;

async function extractJSON(file: File) {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const entries = zip.file(/\.json$/i);
  if (entries.length !== 1) throw new Error("Le ZIP doit contenir une seule sauvegarde JSON.");
  return new Promise<string>((resolve, reject) => {
    // JSZip 3 expose internalStream sur les entrées sans le déclarer dans ses types.
    const entry = entries[0] as JSZip.JSZipObject & {
      internalStream(type: "uint8array"): JSZip.JSZipStreamHelper<Uint8Array>;
    };
    const stream = entry.internalStream("uint8array");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let result = "";
    let size = 0;
    stream.on("data", chunk => {
      try {
        size += chunk.length;
        if (size > maxSize) throw new Error("La sauvegarde dépasse 10 Mo.");
        result += decoder.decode(chunk, { stream: true });
      } catch (err) {
        stream.pause();
        reject(err);
      }
    });
    stream.on("error", reject);
    stream.on("end", () => {
      try { resolve(result + decoder.decode()); } catch (err) { reject(err); }
    });
    stream.resume();
  });
}

export async function readBackup(file: File): Promise<ReleveData> {
  if (!/\.(json|zip)$/i.test(file.name)) throw new Error("Choisissez un fichier JSON ou ZIP de NotePad.");
  if (file.size > maxSize) throw new Error("Le fichier dépasse 10 Mo.");
  try {
    const raw = /\.zip$/i.test(file.name) ? await extractJSON(file) : await file.text();
    const data = JSON.parse(raw.replace(/^\uFEFF/, ""), (key, value) => {
      if (Object.hasOwn(Object.prototype, key)) throw new Error();
      return value;
    });
    schema.parse(data);
    // Conserver aussi les champs inconnus d'une version antérieure.
    return data;
  } catch {
    throw new Error("Sauvegarde illisible ou incompatible. Utilisez le JSON ou le ZIP exporté par NotePad.");
  }
}
