/** Private local binary drafts, scoped by the same account key as composer metadata. */
function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("studiofour-post-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transact<T>(
  key: string,
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("files", mode),
        request = operation(tx.objectStore("files"));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export const savePostDraftFiles = (key: string, files: File[]) =>
  transact(key, "readwrite", (store) => store.put(files, key));
export const loadPostDraftFiles = async (key: string): Promise<File[]> =>
  (await transact<File[] | undefined>(key, "readonly", (store) => store.get(key))) ?? [];
export const clearPostDraftFiles = (key: string) => transact(key, "readwrite", (store) => store.delete(key));
