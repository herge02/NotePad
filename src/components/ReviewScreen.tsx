"use client";

// Vérification avant export : seulement ce qui mérite attention — anomalies,
// requis manquants, modules jamais ouverts (acquittables « sans objet ») —
// puis les totaux et l'export. La relecture exhaustive n'est pas imposée.

import { MODULES, getModule } from "@/lib/formSchema";
import {
  allAnomalies,
  completeness,
  isUnansweredOptIn,
  mezzanineArea,
  missingRequired,
  moduleStatus,
  totalIncludedArea,
} from "@/lib/fieldLogic";
import { exportCSV, exportJSON } from "@/lib/export";
import { exportHandoff, type Format } from "@/lib/handoff";
import { btnPrimary, btnSubtle } from "./ui";
import { useState } from "react";
import type { ReleveData } from "@/lib/types";

export interface ReviewScreenProps {
  releve: ReleveData;
  onGoto: (moduleId: string) => void;
  onMarkNa: (moduleId: string) => void;
}

export default function ReviewScreen({ releve, onGoto, onMarkNa }: ReviewScreenProps) {
  const [busy, setBusy] = useState<Format | null>(null);
  const [error, setError] = useState("");
  const anomalies = allAnomalies(releve);
  const missing = MODULES.filter(m => moduleStatus(m, releve) !== "na").flatMap((m) =>
    missingRequired(m, releve)
      .map((f) => ({ module: m, field: f }))
  );
  const todos = MODULES.filter(
    (m) =>
      m.special !== "summary" &&
      moduleStatus(m, releve) === "todo" &&
      !isUnansweredOptIn(m, releve)
  );
  const questions = MODULES.filter((m) => isUnansweredOptIn(m, releve));
  const { done, total } = completeness(releve);
  const issues = anomalies.length + missing.length;

  const send = async (format: Format) => {
    if (issues > 0 && !confirm(`Exporter malgré ${issues} point${issues > 1 ? "s" : ""} à corriger ?`)) return;
    setBusy(format);
    setError("");
    try {
      await exportHandoff(releve, format);
    } catch {
      setError(format === "pdf"
        ? "Création du PDF impossible. Sauvegardez le JSON pour conserver vos données."
        : "Création du fichier impossible. Vérifiez la disponibilité du modèle Excel en ligne ou téléchargez le PDF et le JSON séparément.");
    } finally {
      setBusy(null);
    }
  };

  const totalArea = totalIncludedArea(releve.floors);
  const mezz = mezzanineArea(releve.floors);

  const listCls =
    "rounded-md border px-3 py-2 text-sm";

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900 dark:bg-blue-950/30">
        <h3 className="font-semibold text-slate-900 dark:text-slate-100">Remise au bureau</h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Le ZIP contient le formulaire Excel avec macros, le rapport PDF et la sauvegarde JSON.
          Pour continuer la saisie, importez le ZIP ou le JSON dans « Mes relevés ».
        </p>
        <button type="button" className={btnPrimary + " my-3 min-h-12 w-full disabled:opacity-60"}
          onClick={() => send("zip")} disabled={!!busy}>
          {busy === "zip" ? "Préparation du dossier…" : "Télécharger le dossier (.zip)"}
        </button>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button type="button" className={btnSubtle + " min-h-11"} disabled={!!busy} onClick={() => send("xlsm")}>
            {busy === "xlsm" ? "Création…" : "Excel (.xlsm)"}
          </button>
          <button type="button" className={btnSubtle + " min-h-11"} disabled={!!busy} onClick={() => send("pdf")}>
            {busy === "pdf" ? "Création…" : "Rapport PDF"}
          </button>
          <button type="button" className={btnSubtle + " min-h-11"} onClick={() => exportJSON(releve)}>Sauvegarde JSON</button>
          <button type="button" className={btnSubtle + " min-h-11"} onClick={() => exportCSV(releve)}>Tableau CSV</button>
        </div>
        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
          L’import reprend les données au moment de l’export. Les modifications ultérieures dans Excel restent dans le classeur.
        </p>
        {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      </section>

      {/* Rien à signaler */}
      {issues === 0 && done === total && questions.length === 0 && (
        <div className={`${listCls} border-green-300 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-950 dark:text-green-200`}>
          ✓ Aucune anomalie, aucun requis manquant — le relevé est prêt à exporter.
        </div>
      )}

      {/* Anomalies */}
      {anomalies.length > 0 && (
        <div className={`${listCls} border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950`}>
          <div className="mb-1 font-semibold text-red-800 dark:text-red-200">
            Pourcentages dépassant 100 % ({anomalies.length})
          </div>
          <ul className="space-y-1">
            {anomalies.map((a, i) => (
              <li key={i} className="flex items-center gap-2 text-red-800 dark:text-red-200">
                <span className="flex-1">{a.message}</span>
                <button
                  type="button"
                  className="min-h-[36px] shrink-0 rounded-md px-2 text-sm font-medium text-blue-700 dark:text-blue-300"
                  onClick={() => onGoto(a.moduleId)}
                >
                  Corriger ›
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Requis manquants */}
      {missing.length > 0 && (
        <div className={`${listCls} border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950`}>
          <div className="mb-1 font-semibold text-amber-800 dark:text-amber-200">
            Champs requis manquants ({missing.length})
          </div>
          <ul className="space-y-1">
            {missing.map((m, i) => (
              <li key={i} className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                <span className="flex-1">
                  {m.module.short} — {m.field.label}
                </span>
                <button
                  type="button"
                  className="min-h-[36px] shrink-0 rounded-md px-2 text-sm font-medium text-blue-700 dark:text-blue-300"
                  onClick={() => onGoto(m.module.id)}
                >
                  Compléter ›
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Questions sans réponse */}
      {questions.length > 0 && (
        <div className={`${listCls} border-slate-200 dark:border-slate-700`}>
          <div className="mb-1 font-semibold text-slate-700 dark:text-slate-300">
            Questions sans réponse ({questions.length})
          </div>
          <ul className="space-y-1">
            {questions.map((m) => (
              <li key={m.id} className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <span className="flex-1">{m.optIn!.question}</span>
                <button
                  type="button"
                  className="min-h-[36px] rounded-md px-2 text-sm text-blue-600"
                  onClick={() => onGoto("hub:" + m.phase)}
                >
                  Répondre ›
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Modules jamais ouverts */}
      {todos.length > 0 && (
        <div className={`${listCls} border-slate-200 dark:border-slate-700`}>
          <div className="mb-1 font-semibold text-slate-700 dark:text-slate-300">
            Modules non remplis ({todos.length})
          </div>
          <ul className="space-y-1">
            {todos.map((m) => (
              <li key={m.id} className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <span className="flex-1">{getModule(m.id)?.title}</span>
                <button
                  type="button"
                  className="min-h-[36px] rounded-md px-2 text-sm text-blue-600"
                  onClick={() => onGoto(m.id)}
                >
                  Ouvrir ›
                </button>
                <button
                  type="button"
                  className="min-h-[36px] rounded-md px-2 text-sm text-slate-500"
                  onClick={() => onMarkNa(m.id)}
                >
                  Sans objet
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Totaux */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          { label: "Complétude", value: `${done}/${total} modules` },
          { label: "Aire totale", value: `${totalArea.toLocaleString("fr-CA")} pi²` },
          ...(mezz > 0 ? [{ label: "Mezzanine", value: `${mezz.toLocaleString("fr-CA")} pi²` }] : []),
          { label: "Pièces", value: String(releve.rooms.length) },
          { label: "Étages", value: String(releve.floors.length) },
        ].map((t) => (
          <div
            key={t.label}
            className="rounded-md border border-slate-200 px-3 py-2 dark:border-slate-700"
          >
            <div className="text-xs text-slate-500">{t.label}</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.value}</div>
          </div>
        ))}
      </div>

    </div>
  );
}
