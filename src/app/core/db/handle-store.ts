import { InjectionToken } from '@angular/core';

export interface HandleStore {
  load(): Promise<FileSystemFileHandle | undefined>;
  save(handle: FileSystemFileHandle): Promise<void>;
  clear(): Promise<void>;
}

export const HANDLE_STORE = new InjectionToken<HandleStore>('HANDLE_STORE');

const DB_NAME = 'money-flow';
const STORE_NAME = 'file-handles';
const KEY = 'current';

export class IndexedDbHandleStore implements HandleStore {
  #connection: Promise<IDBDatabase> | undefined;

  async load(): Promise<FileSystemFileHandle | undefined> {
    const value = await this.#request('readonly', (store) => store.get(KEY));
    return value instanceof FileSystemFileHandle ? value : undefined;
  }

  async save(handle: FileSystemFileHandle): Promise<void> {
    await this.#request('readwrite', (store) => store.put(handle, KEY));
  }

  async clear(): Promise<void> {
    await this.#request('readwrite', (store) => store.delete(KEY));
  }

  async #request(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest,
  ): Promise<unknown> {
    const db = await (this.#connection ??= openDatabase());
    return new Promise<unknown>((resolve, reject) => {
      const request = run(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('IndexedDB request failed.'));
      };
    });
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB could not be opened.'));
    };
  });
}
