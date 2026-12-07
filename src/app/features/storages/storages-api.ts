import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { toApiProblem } from '../../core/api/api-error';
import { Move, NewMove, NewStorage, Storage } from '../../core/api/api-types';

export const STORAGES_URL = '/api/storages';
export const MOVES_URL = '/api/moves';

@Injectable({ providedIn: 'root' })
export class StoragesApi {
  readonly #http = inject(HttpClient);

  create(input: NewStorage): Promise<Storage> {
    const { openings, ...rest } = input;
    const body: NewStorage = {
      ...rest,
      name: rest.name.trim(),
      ...(openings && openings.length > 0 ? { openings } : {}),
    };
    return this.#send(this.#http.post<Storage>(STORAGES_URL, body));
  }

  async rename(id: number, name: string): Promise<void> {
    await this.#send(this.#http.patch<null>(`${STORAGES_URL}/${id}`, { name: name.trim() }));
  }

  async setArchived(id: number, archived: boolean): Promise<void> {
    await this.#send(this.#http.patch<null>(`${STORAGES_URL}/${id}`, { archived }));
  }

  async remove(id: number): Promise<void> {
    await this.#send(this.#http.delete<null>(`${STORAGES_URL}/${id}`));
  }

  move(input: NewMove): Promise<Move> {
    return this.#send(this.#http.post<Move>(MOVES_URL, input));
  }

  async #send<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request);
    } catch (error) {
      throw toApiProblem(error);
    }
  }
}
