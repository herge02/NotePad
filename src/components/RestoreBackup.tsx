"use client";

import { useRef, useState } from "react";
import { readBackup } from "@/lib/restore";
import type { ReleveData } from "@/lib/types";
import { btnPrimary, btnSubtle } from "./ui";

export default function RestoreBackup({ onImport }: { onImport: (r: ReleveData) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ReleveData>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function select(file: File) {
    setError("");
    setPreview(undefined);
    setBusy(true);
    try {
      setPreview(await readBackup(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de lire la sauvegarde.");
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      await onImport(preview);
    } catch {
      setError("Impossible d’enregistrer la copie. Vérifiez l’espace disponible sur cet appareil.");
      setBusy(false);
    }
  }

  return (
    <section className="space-y-2">
      <input
        ref={input}
        type="file"
        aria-label="Fichier de reprise"
        className="hidden"
        accept=".zip,.json,application/zip,application/json"
        onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void select(file);
        }}
      />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className={btnSubtle + " min-h-12 w-full"}>
        {busy ? "Importation…" : "Importer un relevé (.zip ou .json)"}
      </button>
      {preview && (
        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-slate-800 dark:border-blue-900 dark:bg-blue-950 dark:text-slate-100">
          <h2 className="break-words font-bold">{preview.reference || "Sans référence"}</h2>
          <p className="break-words">{String(preview.values.adresse || "")}</p>
          <p>Étages · {preview.floors.length} &nbsp; Pièces · {preview.rooms.length} &nbsp; Rénovations · {preview.renovations.length}</p>
          <p>Modifié le {new Date(preview.updatedAt).toLocaleString("fr-CA")}</p>
          <p>Une copie sera créée sur cet appareil. Les dossiers existants seront conservés.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnPrimary + " min-h-11"} disabled={busy} onClick={restore}>Importer une copie</button>
            <button type="button" className={btnSubtle + " min-h-11"} disabled={busy}
              onClick={() => { setPreview(undefined); setError(""); }}>Annuler</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
  );
}
