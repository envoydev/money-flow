import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import type { Names } from './api-types';

export interface CreatedName {
  readonly name: string;
  readonly created: boolean;
}

@Injectable({ providedIn: 'root' })
export class NamesApi {
  readonly #http = inject(HttpClient);

  names(): Promise<Names> {
    return sendApi(this.#http.get<Names>('/api/names'));
  }

  /** Answers the stored spelling when the name exists in another case (`created: false`). */
  createCategory(name: string): Promise<CreatedName> {
    return sendApi(this.#http.post<CreatedName>('/api/categories', { name }));
  }

  /** Null goes back to the default icon. */
  setIcon(name: string, icon: string | null): Promise<{ name: string; icon: string | null }> {
    return sendApi(
      this.#http.patch<{ name: string; icon: string | null }>('/api/categories', { name, icon }),
    );
  }

  createLabel(name: string): Promise<CreatedName> {
    return sendApi(this.#http.post<CreatedName>('/api/labels', { name }));
  }
}
