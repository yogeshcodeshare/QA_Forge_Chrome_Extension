import type { RunRecord } from '../core/runs';
import type { Draft } from '../core/steps';

/**
 * IndexedDB for recording drafts and screenshots. Shared by the service worker and the
 * side panel (same extension origin). Screenshots are stored as data URLs (JPEG).
 */
const DB_NAME = 'qa-forge';
const VERSION = 2; // v2: runs

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('projectId', 'projectId');
      if (!db.objectStoreNames.contains('shots')) db.createObjectStore('shots', { keyPath: 'id' }).createIndex('draftId', 'draftId');
      if (!db.objectStoreNames.contains('runs')) db.createObjectStore('runs', { keyPath: 'id' }).createIndex('projectId', 'projectId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const r = fn(t.objectStore(store));
        t.oncomplete = () => resolve(r ? (r.result as T) : (undefined as T));
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export interface Shot {
  id: string;
  draftId: string;
  dataUrl: string;
  w: number;
  h: number;
}

export const db = {
  getDraft: (id: string) => tx<Draft | undefined>('drafts', 'readonly', (s) => s.get(id)),
  putDraft: (d: Draft) => tx<IDBValidKey>('drafts', 'readwrite', (s) => s.put({ ...d, updatedAt: Date.now() })),
  async listDrafts(projectId: string): Promise<Draft[]> {
    const all = await tx<Draft[]>('drafts', 'readonly', (s) => s.index('projectId').getAll(projectId));
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async deleteDraft(id: string): Promise<void> {
    const shots = await tx<Shot[]>('shots', 'readonly', (s) => s.index('draftId').getAll(id));
    await tx('shots', 'readwrite', (s) => void shots.forEach((x) => s.delete(x.id)));
    await tx('drafts', 'readwrite', (s) => s.delete(id));
  },
  putShot: (s: Shot) => tx<IDBValidKey>('shots', 'readwrite', (st) => st.put(s)),
  getShot: (id: string) => tx<Shot | undefined>('shots', 'readonly', (s) => s.get(id)),
  deleteShot: (id: string) => tx('shots', 'readwrite', (s) => void s.delete(id)),
  /** Every screenshot of one draft / run (index draftId). */
  async deleteShotsOf(draftId: string): Promise<void> {
    const keys = await tx<IDBValidKey[]>('shots', 'readonly', (s) => s.index('draftId').getAllKeys(draftId));
    if (keys.length) await tx('shots', 'readwrite', (s) => void keys.forEach((k) => s.delete(k)));
  },

  putRun: (r: RunRecord) => tx<IDBValidKey>('runs', 'readwrite', (s) => s.put(r)),
  getRun: (id: string) => tx<RunRecord | undefined>('runs', 'readonly', (s) => s.get(id)),
  /** Newest first; keeps the last 50 per project. */
  async listRuns(projectId: string): Promise<RunRecord[]> {
    const all = (await tx<RunRecord[]>('runs', 'readonly', (s) => s.index('projectId').getAll(projectId))).sort((a, b) => b.startedAt - a.startedAt);
    const old = all.slice(50);
    if (old.length) {
      await tx('runs', 'readwrite', (s) => void old.forEach((r) => s.delete(r.id)));
      for (const r of old) await db.deleteShotsOf(`run:${r.id}`).catch(() => undefined); // Phase 3.1: their pictures too
    }
    return all.slice(0, 50);
  },
  async deleteRun(id: string): Promise<void> {
    await tx('runs', 'readwrite', (s) => void s.delete(id));
    await db.deleteShotsOf(`run:${id}`).catch(() => undefined);
  },
  allRuns: () => tx<RunRecord[]>('runs', 'readonly', (s) => s.getAll()),
};
