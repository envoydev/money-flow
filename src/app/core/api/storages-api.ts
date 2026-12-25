import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { sendApi } from './api-error';
import { BalanceCount, Move, NewMove, NewStorage, Storage } from './api-types';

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
    return sendApi(this.#http.post<Storage>(STORAGES_URL, body));
  }

  async rename(id: number, name: string): Promise<void> {
    await sendApi(this.#http.patch<null>(`${STORAGES_URL}/${id}`, { name: name.trim() }));
  }

  async setArchived(id: number, archived: boolean): Promise<void> {
    await sendApi(this.#http.patch<null>(`${STORAGES_URL}/${id}`, { archived }));
  }

  async setBalance(id: number, count: BalanceCount): Promise<void> {
    await sendApi(this.#http.put<null>(`${STORAGES_URL}/${id}/balance`, count));
  }

  async remove(id: number): Promise<void> {
    await sendApi(this.#http.delete<null>(`${STORAGES_URL}/${id}`));
  }

  move(input: NewMove): Promise<Move> {
    return sendApi(this.#http.post<Move>(MOVES_URL, input));
  }
}
