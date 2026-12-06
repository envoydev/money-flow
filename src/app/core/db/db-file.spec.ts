import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Mock } from 'vitest';

import { DbFile, FileChangedError, FilePermissionError, SaveFailedError } from './db-file';
import { HANDLE_STORE, type HandleStore } from './handle-store';

interface FakeHandleOptions {
  readonly name?: string;
  readonly bytes?: Uint8Array;
  readonly permission?: PermissionState;
}

function fakeHandle({
  name = 'money-flow.db',
  bytes = new Uint8Array([1, 2, 3]),
  permission = 'granted',
}: FakeHandleOptions = {}) {
  const disk = { bytes, lastModified: 1000 };
  const writable = {
    write: vi.fn(async (_chunk: unknown) => undefined),
    close: vi.fn(async () => {
      disk.lastModified += 1;
    }),
    abort: vi.fn(async () => undefined),
  };
  const handle = {
    kind: 'file',
    name,
    getFile: vi.fn(
      async () => new File([disk.bytes.slice()], name, { lastModified: disk.lastModified }),
    ),
    createWritable: vi.fn(async () => writable),
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => permission),
    isSameEntry: vi.fn(async (other: unknown) => other === handle),
  };
  return { handle: handle as unknown as FileSystemFileHandle, raw: handle, writable, disk };
}

describe('DbFile', () => {
  let store: {
    load: Mock<HandleStore['load']>;
    save: Mock<HandleStore['save']>;
    clear: Mock<HandleStore['clear']>;
  };
  let win: Window;

  beforeEach(() => {
    store = {
      load: vi.fn<HandleStore['load']>(async () => undefined),
      save: vi.fn<HandleStore['save']>(async () => undefined),
      clear: vi.fn<HandleStore['clear']>(async () => undefined),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: HANDLE_STORE, useValue: store satisfies HandleStore }],
    });
    const view = TestBed.inject(DOCUMENT).defaultView;
    if (view === null) {
      throw new Error('jsdom has no window');
    }
    win = view;
  });

  afterEach(() => {
    delete win.showOpenFilePicker;
    delete win.showSaveFilePicker;
  });

  it('reports unsupported when the browser has no showOpenFilePicker', () => {
    expect(TestBed.inject(DbFile).support()).toBe('unsupported');
  });

  it('reports supported when the browser has both file pickers', () => {
    win.showOpenFilePicker = vi.fn();
    win.showSaveFilePicker = vi.fn();

    expect(TestBed.inject(DbFile).support()).toBe('supported');
  });

  it('refuses a picked file whose edit permission is denied', async () => {
    const { handle } = fakeHandle({ permission: 'denied' });
    win.showOpenFilePicker = vi.fn(async () => [handle]);

    await expect(TestBed.inject(DbFile).pick()).rejects.toThrow(FilePermissionError);
  });

  it('returns the picked file bytes and stores its handle', async () => {
    const { handle } = fakeHandle({ bytes: new Uint8Array([7, 8]) });
    win.showOpenFilePicker = vi.fn(async () => [handle]);

    const opened = await TestBed.inject(DbFile).pick();

    expect(opened?.name).toBe('money-flow.db');
    expect(Array.from((await opened?.read()) ?? [])).toEqual([7, 8]);
  });

  it('does not remember a picked or created file before it opens', async () => {
    const picked = fakeHandle();
    const created = fakeHandle();
    win.showOpenFilePicker = vi.fn(async () => [picked.handle]);
    win.showSaveFilePicker = vi.fn(async () => created.handle);

    await TestBed.inject(DbFile).pick();
    await TestBed.inject(DbFile).create();

    expect(store.save).not.toHaveBeenCalled();
  });

  it('remembers the handle on request and forgets it only when it is the remembered one', async () => {
    const first = fakeHandle();
    const other = fakeHandle({ name: 'other.db' });
    win.showOpenFilePicker = vi.fn(async () => [first.handle]);
    const opened = await TestBed.inject(DbFile).pick();

    await opened?.remember();
    store.load.mockResolvedValueOnce(other.handle);
    await opened?.forget();
    store.load.mockResolvedValueOnce(first.handle);
    await opened?.forget();

    expect(store.save).toHaveBeenCalledWith(first.handle);
    expect(store.clear).toHaveBeenCalledTimes(1);
  });

  it('does not read the picked file before it is opened', async () => {
    const { handle } = fakeHandle();
    win.showOpenFilePicker = vi.fn(async () => [handle]);

    await TestBed.inject(DbFile).pick();

    expect(handle.getFile).not.toHaveBeenCalled();
  });

  it('returns undefined when the user cancels the picker', async () => {
    win.showOpenFilePicker = vi.fn(async () => {
      throw new DOMException('The user aborted a request.', 'AbortError');
    });

    await expect(TestBed.inject(DbFile).pick()).resolves.toBeUndefined();
    expect(store.save).not.toHaveBeenCalled();
  });

  it('creates a new file as 0 bytes', async () => {
    const { handle } = fakeHandle({ bytes: new Uint8Array([9]) });
    win.showSaveFilePicker = vi.fn(async () => handle);

    const opened = await TestBed.inject(DbFile).create();

    expect((await opened?.read())?.byteLength).toBe(0);
  });

  it('writes the bytes through createWritable and closes the stream', async () => {
    const { handle, writable } = fakeHandle();
    win.showOpenFilePicker = vi.fn(async () => [handle]);
    const opened = await TestBed.inject(DbFile).pick();

    await opened?.write(new Uint8Array([4, 5]));

    expect(writable.write).toHaveBeenCalledWith(new Uint8Array([4, 5]));
    expect(writable.close).toHaveBeenCalled();
  });

  it('reports SaveFailedError and aborts the stream when the write fails', async () => {
    const { handle, writable } = fakeHandle();
    writable.write.mockRejectedValueOnce(new DOMException('gone', 'NotFoundError'));
    win.showOpenFilePicker = vi.fn(async () => [handle]);
    const opened = await TestBed.inject(DbFile).pick();

    await expect(opened?.write(new Uint8Array([1]))).rejects.toThrow(SaveFailedError);
    expect(writable.abort).toHaveBeenCalled();
    expect(writable.close).not.toHaveBeenCalled();
  });

  it('refuses to save over a file that changed on disk after it was read', async () => {
    const { handle, raw, disk } = fakeHandle();
    win.showOpenFilePicker = vi.fn(async () => [handle]);
    const opened = await TestBed.inject(DbFile).pick();
    await opened?.read();
    disk.lastModified = 5000;

    await expect(opened?.write(new Uint8Array([1]))).rejects.toThrow(FileChangedError);
    expect(raw.createWritable).not.toHaveBeenCalled();
  });

  it('keeps saving after its own writes change the file time', async () => {
    const { handle, raw } = fakeHandle();
    win.showOpenFilePicker = vi.fn(async () => [handle]);
    const opened = await TestBed.inject(DbFile).pick();
    await opened?.read();

    await opened?.write(new Uint8Array([1]));
    await opened?.write(new Uint8Array([2]));

    expect(raw.createWritable).toHaveBeenCalledTimes(2);
  });

  it('reports needs-permission for a stored handle that answers prompt', async () => {
    store.load.mockResolvedValueOnce(fakeHandle({ permission: 'prompt' }).handle);

    const result = await TestBed.inject(DbFile).restore();

    expect(result).toEqual({ kind: 'needs-permission', name: 'money-flow.db' });
  });

  it('restores a stored handle that answers granted without a click', async () => {
    store.load.mockResolvedValueOnce(fakeHandle({ permission: 'granted' }).handle);

    const result = await TestBed.inject(DbFile).restore();

    expect(result.kind).toBe('ready');
  });

  it('reports none when nothing is stored', async () => {
    await expect(TestBed.inject(DbFile).restore()).resolves.toEqual({ kind: 'none' });
  });

  it('reopens the stored file after the user grants permission', async () => {
    const { handle, raw } = fakeHandle({ permission: 'granted' });
    store.load.mockResolvedValueOnce(handle);

    const opened = await TestBed.inject(DbFile).reopen();

    expect(raw.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
    expect(opened.name).toBe('money-flow.db');
  });
});
