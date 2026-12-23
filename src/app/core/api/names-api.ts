import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Session } from '../auth/session';
import { sendApi } from './api-error';
import type { Names } from './api-types';

export interface CreatedName {
  readonly name: string;
  readonly created: boolean;
}

interface NamesAnswer {
  /** The place of the read among all reads. */
  readonly read: number;
  readonly userId: number | undefined;
  readonly names: Names;
}

@Injectable({ providedIn: 'root' })
export class NamesApi {
  readonly #http = inject(HttpClient);
  readonly #session = inject(Session);
  readonly #userId = computed(() => this.#session.user()?.id);
  readonly #answer = signal<NamesAnswer | undefined>(undefined);
  #reads = 0;

  /** The last good answer of `names()` for the signed-in user. */
  readonly latest = computed(() => {
    const answer = this.#answer();
    return answer?.userId === this.#userId() ? answer?.names : undefined;
  });

  async names(): Promise<Names> {
    const read = ++this.#reads;
    const userId = this.#userId();
    const names = await sendApi(this.#http.get<Names>('/api/names'));
    if (read > (this.#answer()?.read ?? 0)) this.#answer.set({ read, userId, names });
    return names;
  }

  /** Answers the stored spelling when the name exists in another case (`created: false`). */
  createCategory(name: string, nameUk?: string): Promise<CreatedName> {
    return sendApi(this.#http.post<CreatedName>('/api/categories', withNameUk(name, nameUk)));
  }

  /** Null goes back to the default icon. */
  setIcon(name: string, icon: string | null): Promise<{ name: string; icon: string | null }> {
    return sendApi(
      this.#http.patch<{ name: string; icon: string | null }>('/api/categories', { name, icon }),
    );
  }

  /** Null takes the Ukrainian name away. */
  async setCategoryNameUk(name: string, nameUk: string | null): Promise<void> {
    await sendApi(this.#http.patch('/api/categories', { name, nameUk }));
  }

  createLabel(name: string, nameUk?: string): Promise<CreatedName> {
    return sendApi(this.#http.post<CreatedName>('/api/labels', withNameUk(name, nameUk)));
  }

  /** Null takes the Ukrainian name away. */
  async setLabelNameUk(name: string, nameUk: string | null): Promise<void> {
    await sendApi(this.#http.patch('/api/labels', { name, nameUk }));
  }
}

function withNameUk(name: string, nameUk: string | undefined): object {
  return nameUk === undefined ? { name } : { name, nameUk };
}
