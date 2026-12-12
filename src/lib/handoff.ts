import JSZip from "jszip";
import { download, safeName } from "./export";
import { buildExcel } from "./exportExcel";
import { buildPDF } from "./exportPDF";
import type { ReleveData } from "./types";

export type Format = "zip" | "xlsm" | "pdf";

export async function exportHandoff(r: ReleveData, format: Format) {
  const base = "releve_" + safeName(r);
  if (format === "pdf") {
    download(base + ".pdf", new Blob([await buildPDF(r)], { type: "application/pdf" }));
    return;
  }

  const excel = await buildExcel(r);
  if (format === "xlsm") {
    download(base + ".xlsm", new Blob([excel], {
      type: "application/vnd.ms-excel.sheet.macroEnabled.12",
    }));
    return;
  }

  const zip = new JSZip();
  zip.file(base + ".xlsm", excel);
  zip.file(base + ".pdf", await buildPDF(r));
  zip.file(base + ".json", JSON.stringify(r, null, 2));
  download(base + ".zip", await zip.generateAsync({ type: "blob" }));
}
