import { DOCUMENT, inject, Injectable } from '@angular/core';

import { HANDLE_STORE, type HandleStore } from './handle-store';

export class SaveFailedError extends Error {
  override readonly name = 'SaveFailedError';
}

export class FileChangedError extends Error {
  override readonly name = 'FileChangedError';
}

export class FilePermissionError extends Error {
  override readonly name = 'FilePermissionError';
}

export interface OpenedFile {
  readonly name: string;
  read(): Promise<Uint8Array>;
  write(bytes: Uint8Array): Promise<void>;
  remember(): Promise<void>;
  forget(): Promise<void>;
}

export type RestoreResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'needs-permission'; readonly name: string }
  | { readonly kind: 'ready'; readonly file: OpenedFile };

const READ_WRITE: FileSystemHandlePermissionDescriptor = { mode: 'readwrite' };

const PICKER_TYPES: FilePickerAcceptType[] = [
  {
    description: 'SQLite database',
    accept: { 'application/vnd.sqlite3': ['.db', '.sqlite', '.sqlite3'] },
  },
];

@Injectable({ providedIn: 'root' })
export class DbFile {
  readonly #window = inject(DOCUMENT).defaultView;
  readonly #store = inject(HANDLE_STORE);

  support(): 'supported' | 'unsupported' {
    const win = this.#window;
    return win !== null &&
      typeof win.showOpenFilePicker === 'function' &&
      typeof win.showSaveFilePicker === 'function'
      ? 'supported'
      : 'unsupported';
  }

  async create(): Promise<OpenedFile | undefined> {
    const showSave = this.#window?.showSaveFilePicker?.bind(this.#window);
    if (showSave === undefined) {
      throw new FilePermissionError('This browser cannot create files on disk.');
    }
    const handle = await cancellable(
      showSave({ suggestedName: 'money-flow.db', types: PICKER_TYPES }),
    );
    if (handle === undefined) {
      return undefined;
    }
    return openedFile(handle, this.#store, { keepsContents: false });
  }

  async pick(): Promise<OpenedFile | undefined> {
    const showOpen = this.#window?.showOpenFilePicker?.bind(this.#window);
    if (showOpen === undefined) {
      throw new FilePermissionError('This browser cannot open files on disk.');
    }
    const handles = await cancellable(showOpen({ multiple: false, types: PICKER_TYPES }));
    const handle = handles?.[0];
    if (handle === undefined) {
      return undefined;
    }
    await requestReadWrite(handle);
    return openedFile(handle, this.#store, { keepsContents: true });
  }

  async restore(): Promise<RestoreResult> {
    const handle = await this.#store.load();
    if (handle === undefined) {
      return { kind: 'none' };
    }
    const permission = (await handle.queryPermission?.(READ_WRITE)) ?? 'prompt';
    if (permission !== 'granted') {
      return { kind: 'needs-permission', name: handle.name };
    }
    return { kind: 'ready', file: openedFile(handle, this.#store, { keepsContents: true }) };
  }

  async reopen(): Promise<OpenedFile> {
    const handle = await this.#store.load();
    if (handle === undefined) {
      throw new FilePermissionError('No database file is remembered.');
    }
    await requestReadWrite(handle);
    return openedFile(handle, this.#store, { keepsContents: true });
  }
}

async function cancellable<T>(picker: Promise<T>): Promise<T | undefined> {
  try {
    return await picker;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return undefined;
    }
    throw error;
  }
}

async function requestReadWrite(handle: FileSystemFileHandle): Promise<void> {
  const permission = (await handle.requestPermission?.(READ_WRITE)) ?? 'granted';
  if (permission !== 'granted') {
    throw new FilePermissionError(`Permission to edit ${handle.name} was not given.`);
  }
}

interface DiskVersion {
  readonly lastModified: number;
  readonly size: number;
}

function diskVersion(file: File): DiskVersion {
  return { lastModified: file.lastModified, size: file.size };
}

function openedFile(
  handle: FileSystemFileHandle,
  store: HandleStore,
  { keepsContents }: { readonly keepsContents: boolean },
): OpenedFile {
  let known: DiskVersion | undefined;
  return {
    name: handle.name,
    read: async () => {
      if (!keepsContents) {
        return new Uint8Array(0);
      }
      const file = await handle.getFile();
      known = diskVersion(file);
      return new Uint8Array(await file.arrayBuffer());
    },
    remember: () => store.save(handle),
    forget: async () => {
      const remembered = await store.load();
      if (remembered !== undefined && (await remembered.isSameEntry(handle))) {
        await store.clear();
      }
    },
    write: async (data) => {
      if (known !== undefined) {
        const onDisk = diskVersion(await handle.getFile());
        if (onDisk.lastModified !== known.lastModified || onDisk.size !== known.size) {
          throw new FileChangedError(
            `${handle.name} changed on disk after it was opened, for example in another browser. Nothing was saved: reload the page to open the newer copy.`,
          );
        }
      }
      let writable: FileSystemWritableFileStream;
      try {
        writable = await handle.createWritable();
      } catch (error) {
        throw new SaveFailedError(`Could not open ${handle.name} for writing.`, { cause: error });
      }
      try {
        await writable.write(new Uint8Array(data));
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => undefined);
        throw new SaveFailedError(`Could not save ${handle.name}.`, { cause: error });
      }
      known = diskVersion(await handle.getFile());
    },
  };
}
