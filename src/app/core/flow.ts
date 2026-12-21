import type { Direction } from './api/api-types';

export type Flow = 'deposit' | 'withdraw';

/** A spend stores the money that went out as a positive amount; an income or a transfer stores it as a negative one. */
export function flowOf(direction: Direction, amountMinor: number): Flow {
  const storesOutAsPositive = direction === 'spend' || direction === 'planned';
  return storesOutAsPositive === amountMinor > 0 ? 'withdraw' : 'deposit';
}
