import { DOCUMENT, inject, Injectable } from '@angular/core';

import { HANDLE_STORE } from './handle-store';

export class SaveFailedError extends Error {
  override readonly name = 'SaveFailedError';
}

export class FilePermissionError extends Error {
  override readonly name = 'FilePermissionError';
}

export interface OpenedFile {
  readonly name: string;
  read(): Promise<Uint8Array>;
  write(bytes: Uint8Array): Promise<void>;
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
    await this.#store.save(handle);
    return openedFile(handle, async () => new Uint8Array(0));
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
    await this.#store.save(handle);
    return openedFile(handle, () => readBytes(handle));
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
    return { kind: 'ready', file: openedFile(handle, () => readBytes(handle)) };
  }

  async reopen(): Promise<OpenedFile> {
    const handle = await this.#store.load();
    if (handle === undefined) {
      throw new FilePermissionError('No database file is remembered.');
    }
    await requestReadWrite(handle);
    return openedFile(handle, () => readBytes(handle));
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

async function readBytes(handle: FileSystemFileHandle): Promise<Uint8Array> {
  const file = await handle.getFile();
  return new Uint8Array(await file.arrayBuffer());
}

function openedFile(handle: FileSystemFileHandle, read: () => Promise<Uint8Array>): OpenedFile {
  return {
    name: handle.name,
    read,
    write: async (data) => {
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
    },
  };
}
