import { InjectionToken } from '@angular/core';

export interface DbLock {
  acquire(): Promise<boolean>;
}

export const DB_LOCK = new InjectionToken<DbLock>('DB_LOCK');

const LOCK_NAME = 'money-flow-db';

export class WebDbLock implements DbLock {
  readonly #locks: LockManager | undefined;
  #attempt: Promise<boolean> | undefined;

  constructor(locks: LockManager | undefined) {
    this.#locks = locks;
  }

  async acquire(): Promise<boolean> {
    const previous = this.#attempt;
    if (previous !== undefined && (await previous)) {
      return true;
    }
    const current = this.#attempt;
    if (current !== undefined && current !== previous) {
      return current;
    }
    const attempt = this.#request();
    this.#attempt = attempt;
    attempt.catch(() => {
      if (this.#attempt === attempt) {
        this.#attempt = undefined;
      }
    });
    return attempt;
  }

  #request(): Promise<boolean> {
    const locks = this.#locks;
    if (locks === undefined) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve, reject) => {
      locks
        .request(LOCK_NAME, { ifAvailable: true }, (lock) => {
          if (lock === null) {
            resolve(false);
            return undefined;
          }
          resolve(true);
          // The lock lasts while this promise is pending, so it never settles: the tab owns the file until it closes.
          return new Promise<never>(() => undefined);
        })
        .catch(reject);
    });
  }
}
