import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import type { ReleveData } from "../src/lib/types";

const sample: ReleveData = {
  id: "original", reference: "DEMO-014_2026-10-03",
  createdAt: "2026-10-03T13:00:00.000Z", updatedAt: "2026-10-03T15:10:00.000Z",
  values: {
    no_dossier: "DEMO-014", date_releve: "2026-10-03", inspecte_par: "Équipe terrain",
    adresse: "14, rue de l’Exemple, Québec", secteur: "Résidentiel", utilisation: "Résidentielle",
    revetement_toiture: ["Membrane élastomère"],
    annee_construction: 1995, chauffage: { "Autre": { checked: true, quantity: "2", note: "Électrique" } },
    notes_generales: "Entrée par la cour. Visite du sous-sol et du rez-de-chaussée.",
    piscine: "non", piscine_forme: "Ancienne réponse", spa: "non", gicleurs_presents: "oui",
    gicleurs_notes: "Présents au sous-sol", structure_batiment: { Bois: 75, Acier: 25 },
  },
  floors: [
    { id: "ss", label: "Sous-sol", type: "Sous-sol", area: 1200, included: false },
    { id: "rdc", label: "RDC", type: "Rez-de-chaussée", area: 1200, height: 9, perimeter: 140, included: true },
    { id: "mz", label: "Mezzanine", type: "Mezzanine", area: 240, included: true },
  ],
  matrices: { composition_planchers: { rdc: { "Dalle structurale": 100 } } },
  rooms: [{
    id: "cuisine1", type: "cuisine", label: "Cuisine du logement 2", floorId: "rdc",
    width: 10, depth: 12, area: 120, floorFinishes: ["Céramique"], wallFinishes: ["Placoplâtre"],
    ceilingFinishes: ["Plâtre"], specific: { armoires: ["Bois"] }, notes: "Îlot central & évier double.",
  }],
  renovations: [{ id: "toit", type: "Toiture", year: "2020", description: "Membrane remplacée" }],
};

async function selectFile(page: Page, data: unknown) {
  await page.locator('input[type=file]').setInputFiles({
    name: "releve.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
  });
}

async function getFile(page: Page, name: string) {
  const download = page.waitForEvent("download", { timeout: 10000 });
  await page.getByRole("button", { name, exact: true }).click();
  const file = await download;
  return readFile(await file.path());
}

test("première visite, remise hors ligne et reprise du ZIP sans écrasement", async ({ page, context }, info) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("/");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("+ Nouveau relevé")).toBeVisible();
  await selectFile(page, sample);
  await page.getByText("Importer une copie").click();
  await page.getByRole("banner").getByText("Exporter", { exact: true }).click();
  await expect(page.getByText("Remise au bureau")).toBeVisible();
  await page.screenshot({ animations: "disabled", path: info.outputPath("verification.png") });
  const archive = await getFile(page, "Télécharger le dossier (.zip)");
  const zip = await JSZip.loadAsync(archive, { checkCRC32: true });
  expect(Object.keys(zip.files)).toHaveLength(3);
  const backup = JSON.parse(await zip.file(/\.json$/)[0].async("string"));
  expect(backup.id).not.toBe(sample.id);
  expect(backup).toMatchObject({ ...sample, id: backup.id, updatedAt: backup.updatedAt });

  const pdf = await zip.file(/\.pdf$/)[0].async("nodebuffer");
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(0);
  const excel = await zip.file(/\.xlsm$/)[0].async("nodebuffer");
  const workbook = await JSZip.loadAsync(excel, { checkCRC32: true });
  const template = await JSZip.loadAsync(await readFile("public/modele_releve.xlsm"));
  const vba = "xl/vbaProject.bin";
  expect(await workbook.file(vba)!.async("nodebuffer")).toEqual(await template.file(vba)!.async("nodebuffer"));
  const form = await workbook.file("xl/worksheets/sheet1.xml")!.async("string");
  expect(form).toContain("DEMO-014");
  expect(form).toContain("SUM(C81,C93)</f><v>1440</v>");
  expect(form).toMatch(/<c r="G128"[^>]*><v>100<\/v>/);
  expect(form).toMatch(/<c r="J168"[^>]*><is><t[^>]*>X  Membrane élastomère/);
  const detail = await workbook.file("xl/worksheets/detail.xml")!.async("string");
  expect(detail).toContain("Cuisine du logement 2");
  expect(detail).toContain("Îlot central &amp; évier double.");
  expect(detail).not.toContain("Ancienne réponse");
  for (const [name, body] of Object.entries({ "dossier.zip": archive, "rapport.pdf": pdf, "formulaire.xlsm": excel })) {
    await writeFile(info.outputPath(name), body);
  }

  await page.getByText("‹ Mes relevés").click();
  await page.locator('input[type=file]').setInputFiles({ name: "dossier.zip", mimeType: "application/zip", buffer: archive });
  await page.getByText("Importer une copie").click();
  await page.getByRole("banner").getByText("Exporter", { exact: true }).click();
  const restored = JSON.parse((await getFile(page, "Sauvegarde JSON")).toString());
  expect(restored.id).not.toBe(backup.id);
  expect(restored).toMatchObject({ ...sample, id: restored.id, updatedAt: restored.updatedAt });
  await page.getByText("‹ Mes relevés").click();
  await expect(page.getByText("+ Nouveau relevé")).toBeVisible();
  await page.reload();
  await expect(page.getByText(sample.reference, { exact: true })).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("fichier incompatible et annulation sans écriture", async ({ page }) => {
  await page.goto("/");
  await selectFile(page, { ...sample, values: { ...sample.values, chauffage: 22 } });
  await expect(page.getByRole("alert").filter({ hasText: "Sauvegarde" })).toContainText("incompatible");
  await selectFile(page, { ...sample, floors: [sample.floors[0], sample.floors[0]] });
  await expect(page.getByRole("alert").filter({ hasText: "Sauvegarde" })).toBeVisible();
  await selectFile(page, sample);
  await page.getByText("Annuler").click();
  await expect(page.getByText("Supprimer")).toHaveCount(0);
});

test("dossier partiel, notes longues et exports individuels", async ({ page }, info) => {
  page.on("dialog", dialog => dialog.accept());
  await page.goto("/");
  await selectFile(page, { ...sample, values: { date_releve: "2026-10-03",
    notes_generales: "Béton, acier & céramique. ".repeat(260) + "\n" + "W".repeat(140) + " FIN" } });
  await page.getByText("Importer une copie").click();
  await page.getByRole("banner").getByText("Exporter", { exact: true }).click();
  const pdf = await getFile(page, "Rapport PDF");
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(2);
  await writeFile(info.outputPath("long.pdf"), pdf);
  const workbook = await JSZip.loadAsync(await getFile(page, "Excel (.xlsm)"));
  const sheet = await workbook.file("xl/worksheets/sheet1.xml")!.async("string");
  expect(sheet).toMatch(/<c r="C9"[^>]*t="inlineStr"><is><t xml:space="preserve"\/><\/is><\/c>/);
  expect(await workbook.file("xl/worksheets/detail.xml")!.async("string")).toContain(" FIN");
  const csv = (await getFile(page, "Tableau CSV")).toString();
  expect(csv).toContain("Îlot central & évier double.");
});

test("la dernière modification est enregistrée même en quittant aussitôt", async ({ page }) => {
  await page.goto("/");
  await page.getByText("+ Nouveau relevé").click();
  await page.locator('input[type="text"]').first().fill("D-123");
  await page.getByPlaceholder("Numéro, rue, ville").fill("1, rue Exemple");
  await page.getByText("‹ Mes relevés").click();
  await expect(page.getByText("+ Nouveau relevé")).toBeVisible();
  await page.reload();
  await expect(page.getByText("1, rue Exemple")).toBeVisible();
  await expect(page.getByText(/D-123_/)).toBeVisible();
});

test("en cas de saturation, la dernière saisie reste exportable", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("releve:")) throw new DOMException("Stockage plein", "QuotaExceededError");
      original.call(this, key, value);
    };
  });
  await page.goto("/");
  await page.getByText("+ Nouveau relevé").click();
  await page.locator('input[type="text"]').first().fill("D-456");
  await page.getByText("‹ Mes relevés").click();
  await expect(page.getByText(/Échec de la sauvegarde/)).toBeVisible();
  const saved = JSON.parse((await getFile(page, "Télécharger le JSON")).toString());
  expect(saved.values.no_dossier).toBe("D-456");
});

test("une sauvegarde de secours plus récente prime sur la version IndexedDB", async ({ page }) => {
  await page.goto("/");
  await selectFile(page, sample);
  await page.getByText("Importer une copie").click();
  await page.getByRole("banner").getByText("Exporter", { exact: true }).click();
  const r = JSON.parse((await getFile(page, "Sauvegarde JSON")).toString());
  r.values.adresse = "42, avenue de la Reprise";
  r.updatedAt = new Date(Date.parse(r.updatedAt) + 1000).toISOString();
  await page.evaluate(copy => localStorage.setItem("releve:" + copy.id, JSON.stringify(copy)), r);
  await page.reload();
  await page.getByText("Exporter", { exact: true }).click();
  expect(JSON.parse((await getFile(page, "Sauvegarde JSON")).toString()).values.adresse).toBe(r.values.adresse);
  await page.getByText("‹ Mes relevés").click();
  await expect(page.getByText(r.values.adresse)).toHaveCount(1);
});
