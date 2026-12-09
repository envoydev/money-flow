import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';

export interface CreatedName {
  readonly name: string;
  readonly created: boolean;
}

@Injectable({ providedIn: 'root' })
export class NamesApi {
  readonly #http = inject(HttpClient);

  /** Answers the stored spelling when the name exists in another case (`created: false`). */
  createCategory(name: string): Promise<CreatedName> {
    return sendApi(this.#http.post<CreatedName>('/api/categories', { name }));
  }

  createLabel(name: string): Promise<CreatedName> {
    return sendApi(this.#http.post<CreatedName>('/api/labels', { name }));
  }
}
