/** Минимальная обёртка над IndexedDB: песни пользователя (вместе с аудиофайлами) хранятся в браузере. */
const DB_NAME = 'singing-ball';
const DB_VERSION = 1;
export const STORE_SONGS = 'songs';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB недоступна в этом браузере'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SONGS)) db.createObjectStore(STORE_SONGS, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error('Не удалось открыть IndexedDB'));
      };
    });
  }
  return dbPromise;
}

async function withStore<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? req.error ?? new Error('Ошибка IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('Транзакция IndexedDB прервана'));
  });
}

export const idbGetAll = <T>(store: string) => withStore<T[]>(store, 'readonly', s => s.getAll() as IDBRequest<T[]>);
export const idbGet = <T>(store: string, key: string) =>
  withStore<T | undefined>(store, 'readonly', s => s.get(key) as IDBRequest<T | undefined>);
export const idbPut = <T>(store: string, value: T) => withStore<IDBValidKey>(store, 'readwrite', s => s.put(value));
export const idbDelete = (store: string, key: string) => withStore<undefined>(store, 'readwrite', s => s.delete(key));
