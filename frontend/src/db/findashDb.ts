import type { BackupMeta, Dataset, TourState } from "../lib/types";
import type { AnalyticsPeriod } from "../utils/router";
import { normalizeDataset, serializeDataset } from "../utils/schema";

const DB_NAME = "findash";
const DB_VERSION = 1;
const MAX_BACKUPS = 5;
const CHANNEL_NAME = "findash-sync";

export interface WorkspaceRecord {
  dataset: Dataset;
  isDemo: boolean;
  updatedAt: string;
}

export interface BackupRecord {
  id: string;
  reason: string;
  createdAt: string;
  dataset: Dataset;
}

export type AppStateMap = {
  theme: "light" | "dark";
  privacy: boolean;
  analyticsPeriod: AnalyticsPeriod;
  tour: TourState;
  backupMeta: BackupMeta;
};

export type SyncMessage = {
  type: "workspace-updated" | "workspace-cleared" | "app-state-updated";
  tabId: string;
  key?: keyof AppStateMap;
  updatedAt?: string;
};

export const TOUR_VERSION = 1;

export const DEFAULT_TOUR_STATE: TourState = {
  version: TOUR_VERSION,
  status: "pending",
  lastStepIndex: 0
};

const TAB_ID = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
  ? crypto.randomUUID()
  : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("workspace")) {
        db.createObjectStore("workspace");
      }
      if (!db.objectStoreNames.contains("appState")) {
        db.createObjectStore("appState");
      }
      if (!db.objectStoreNames.contains("backups")) {
        db.createObjectStore("backups", { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error("Failed to open IndexedDB."));
    };
  });
  return dbPromise;
}

function getRecord<T>(storeName: string, key: string): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error(`Failed to read ${storeName}.${key}`));
      })
  );
}

function putRecord<T>(storeName: string, value: T, key?: string): Promise<void> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        const store = tx.objectStore(storeName);
        if (key !== undefined) store.put(value, key);
        else store.put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error(`Failed to write ${storeName}`));
        tx.onabort = () => reject(tx.error ?? new Error(`Transaction aborted for ${storeName}`));
      })
  );
}

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
  }
  return channel;
}

function broadcast(message: Omit<SyncMessage, "tabId">) {
  try {
    getChannel()?.postMessage({ ...message, tabId: TAB_ID } satisfies SyncMessage);
  } catch {
    // Ignore broadcast failures in restricted contexts.
  }
}

export function subscribeSync(handler: (message: SyncMessage) => void): () => void {
  const ch = getChannel();
  if (!ch) return () => {};
  const listener = (event: MessageEvent<SyncMessage>) => {
    if (!event.data || event.data.tabId === TAB_ID) return;
    handler(event.data);
  };
  ch.addEventListener("message", listener);
  return () => ch.removeEventListener("message", listener);
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      return await navigator.storage.persist();
    }
  } catch {
    // Graceful fallback if denied or unsupported.
  }
  return false;
}

export async function loadWorkspace(): Promise<WorkspaceRecord | null> {
  const record = await getRecord<WorkspaceRecord>("workspace", "current");
  if (!record || !record.dataset) return null;
  try {
    return {
      dataset: normalizeDataset(record.dataset),
      isDemo: Boolean(record.isDemo),
      updatedAt: record.updatedAt || new Date().toISOString()
    };
  } catch {
    return null;
  }
}

export async function saveWorkspace(dataset: Dataset, options?: { isDemo?: boolean; silent?: boolean }): Promise<WorkspaceRecord> {
  const normalized = serializeDataset(dataset);
  const record: WorkspaceRecord = {
    dataset: normalized,
    isDemo: Boolean(options?.isDemo),
    updatedAt: new Date().toISOString()
  };
  await putRecord("workspace", record, "current");
  if (!record.isDemo) {
    void requestPersistentStorage();
  }
  if (!options?.silent) {
    broadcast({ type: "workspace-updated", updatedAt: record.updatedAt });
  }
  return record;
}

export async function loadAppState<K extends keyof AppStateMap>(key: K): Promise<AppStateMap[K] | null> {
  return getRecord<AppStateMap[K]>("appState", key);
}

export async function saveAppState<K extends keyof AppStateMap>(key: K, value: AppStateMap[K], silent = false): Promise<void> {
  await putRecord("appState", value, key);
  if (!silent) {
    broadcast({ type: "app-state-updated", key });
  }
}

export async function saveSafetyBackup(dataset: Dataset, reason: string): Promise<void> {
  try {
    const normalized = serializeDataset(dataset);
    if (normalized.snapshots.length === 0) return;
    const now = new Date().toISOString();
    const record: BackupRecord = {
      id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
      reason,
      createdAt: now,
      dataset: normalized
    };
    await putRecord("backups", record);
    await pruneBackups();
  } catch {
    // Never block primary user action if safety backup fails.
  }
}

async function pruneBackups(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("backups", "readwrite");
    const store = tx.objectStore("backups");
    const req = store.getAllKeys();
    req.onsuccess = () => {
      const keys = (req.result as string[]).sort();
      const excess = keys.length - MAX_BACKUPS;
      for (let i = 0; i < excess; i += 1) {
        store.delete(keys[i]);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Failed to prune backups."));
  });
}

export async function listBackups(): Promise<BackupRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("backups", "readonly");
    const req = tx.objectStore("backups").getAll();
    req.onsuccess = () => {
      const rows = (req.result as BackupRecord[]) ?? [];
      resolve(rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    };
    req.onerror = () => reject(req.error ?? new Error("Failed to list backups."));
  });
}

export async function clearWorkspaceOnly(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("workspace", "readwrite");
    tx.objectStore("workspace").delete("current");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Failed to clear workspace."));
  });
  broadcast({ type: "workspace-cleared" });
}

export async function clearAllData(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["workspace", "appState", "backups"], "readwrite");
    tx.objectStore("workspace").clear();
    tx.objectStore("appState").clear();
    tx.objectStore("backups").clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Failed to clear IndexedDB."));
  });
  broadcast({ type: "workspace-cleared" });
}
