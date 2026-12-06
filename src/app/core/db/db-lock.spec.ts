import { WebDbLock } from './db-lock';

type LockCallback = (lock: Lock | null) => unknown;

function fakeLocks(grant: boolean) {
  const results: unknown[] = [];
  const request = vi.fn((_name: string, _options: LockOptions, callback: LockCallback) => {
    results.push(callback(grant ? ({ name: 'money-flow-db', mode: 'exclusive' } as Lock) : null));
    return new Promise<unknown>(() => undefined);
  });
  return { locks: { request } as unknown as LockManager, request, results };
}

describe('WebDbLock', () => {
  it('resolves true and keeps the callback pending when the lock is granted', async () => {
    const { locks, results } = fakeLocks(true);

    expect(await new WebDbLock(locks).acquire()).toBe(true);
    const settled = await Promise.race([results[0], Promise.resolve('pending')]);
    expect(settled).toBe('pending');
  });

  it('resolves false when the callback receives null', async () => {
    const { locks } = fakeLocks(false);

    expect(await new WebDbLock(locks).acquire()).toBe(false);
  });

  it('a second acquire in the same tab resolves true without a new request', async () => {
    const { locks, request } = fakeLocks(true);
    const lock = new WebDbLock(locks);

    await lock.acquire();
    const second = await lock.acquire();

    expect(second).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('asks again after a refusal', async () => {
    const { locks, request } = fakeLocks(false);
    const lock = new WebDbLock(locks);

    await lock.acquire();
    await lock.acquire();

    expect(request).toHaveBeenCalledTimes(2);
  });

  it('resolves true in a browser without navigator.locks', async () => {
    expect(await new WebDbLock(undefined).acquire()).toBe(true);
  });
});
