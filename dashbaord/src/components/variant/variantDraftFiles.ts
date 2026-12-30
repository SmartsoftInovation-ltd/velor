// The images picked on the Create Variant form, kept across a reload. Files do
// not fit in localStorage, so they live in IndexedDB beside the text draft.
import { scopedStorageKey } from "../../lib/session";

export type VariantFiles = { image: File[]; thumbnail: File | null; ogImage: File | null };

const DB_NAME = "VariantDraftDB";
const STORE_NAME = "draft_files";

// One database serves the whole browser, so the record key names the store
const recordKey = () => scopedStorageKey("variant_draft_files");

const run = <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE_NAME);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction(STORE_NAME, mode);
        const request = action(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => {
          db.close();
          resolve(request.result);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      } catch (e) {
        db.close();
        reject(e);
      }
    };
  });

// Storage blocked or full: the form still works, its images just do not survive a reload
export const loadDraftFiles = async (): Promise<VariantFiles[] | null> => {
  try {
    return (await run<VariantFiles[] | undefined>("readonly", (s) => s.get(recordKey()))) ?? null;
  } catch {
    return null;
  }
};

export const saveDraftFiles = async (files: VariantFiles[]): Promise<void> => {
  try {
    await run("readwrite", (s) => s.put(files, recordKey()));
  } catch {
    // See above
  }
};

export const clearDraftFiles = async (): Promise<void> => {
  try {
    await run("readwrite", (s) => s.delete(recordKey()));
  } catch {
    // See above
  }
};
