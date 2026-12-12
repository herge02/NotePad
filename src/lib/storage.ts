// Persistance locale des relevés : IndexedDB en priorité, repli localStorage.
// Tout est asynchrone pour garder une API unique.

import type { ReleveData, ReleveMeta } from "./types";

const DB_NAME = "releve-batiment";
const DB_VERSION = 1;
const STORE = "releves";
const LS_PREFIX = "releve:";
const LS_ACTIVE = "releve-active-id";

function hasIndexedDB(): boolean {
  return typeof indexedDB !== "undefined";
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        t.oncomplete = () => resolve(req.result);
        t.onabort = () => reject(t.error ?? req.error);
        t.onerror = () => reject(t.error ?? req.error);
      })
  );
}

export async function saveReleve(releve: ReleveData): Promise<void> {
  if (hasIndexedDB()) {
    try {
      await tx("readwrite", (s) => s.put(releve));
      try {
        const backup = localCopy(releve.id);
        if (backup && backup.updatedAt <= releve.updatedAt) localStorage.removeItem(LS_PREFIX + releve.id);
      } catch { /* la transaction IndexedDB est confirmée */ }
      return;
    } catch {
      // repli localStorage ci-dessous
    }
  }
  localStorage.setItem(LS_PREFIX + releve.id, JSON.stringify(releve));
}

function localCopy(id: string): ReleveData | undefined {
  try {
    const raw = localStorage.getItem(LS_PREFIX + id);
    return raw ? JSON.parse(raw) : undefined;
  } catch { return undefined; }
}

/** Filet de secours synchrone si iPadOS suspend la page avant la transaction. */
export function saveBeforeSuspend(releve: ReleveData) {
  try { localStorage.setItem(LS_PREFIX + releve.id, JSON.stringify(releve)); }
  catch { /* IndexedDB reste le stockage principal. */ }
}

export async function loadReleve(id: string): Promise<ReleveData | undefined> {
  if (hasIndexedDB()) {
    try {
      const r = await tx<ReleveData | undefined>("readonly", (s) => s.get(id) as IDBRequest<ReleveData | undefined>);
      const backup = localCopy(id);
      if (r) return backup && backup.updatedAt > r.updatedAt ? backup : r;
    } catch {
      // repli localStorage ci-dessous
    }
  }
  return localCopy(id);
}

/** charge tous les relevés (pour l'écran « Mes relevés » : jauge, anomalies) */
export async function listRelevesFull(): Promise<ReleveData[]> {
  const all: ReleveData[] = [];
  if (hasIndexedDB()) {
    try {
      const rows = await tx<ReleveData[]>("readonly", (s) => s.getAll() as IDBRequest<ReleveData[]>);
      all.push(...rows);
    } catch {
      // repli localStorage ci-dessous
    }
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(LS_PREFIX)) continue;
      const r = localCopy(key.slice(LS_PREFIX.length));
      if (!r || typeof r.updatedAt !== "string") continue;
      const index = all.findIndex(x => x.id === r.id);
      if (index < 0) all.push(r);
      else if (all[index].updatedAt < r.updatedAt) all[index] = r;
    }
  } catch { /* localStorage inaccessible */ }
  all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return all;
}

export async function listReleves(): Promise<ReleveMeta[]> {
  return (await listRelevesFull()).map(({ id, reference, updatedAt }) => ({ id, reference, updatedAt }));
}

export async function deleteReleve(id: string): Promise<void> {
  if (hasIndexedDB()) {
    try {
      await tx("readwrite", (s) => s.delete(id));
    } catch {
      // repli localStorage ci-dessous
    }
  }
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(LS_PREFIX + id);
  }
}

export function getActiveId(): string | null {
  try { return localStorage.getItem(LS_ACTIVE); } catch { return null; }
}

export function setActiveId(id: string): void {
  try { localStorage.setItem(LS_ACTIVE, id); } catch { /* facultatif */ }
}
