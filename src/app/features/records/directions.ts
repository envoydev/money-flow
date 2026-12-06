import type { Direction } from '../../core/api/api-types';

export const DIRECTIONS: readonly Direction[] = [
  'spend',
  'income',
  'transfer',
  'carry_over',
  'planned',
];

export const DIRECTION_LABELS: Record<Direction, string> = {
  spend: 'Spend',
  income: 'Income',
  transfer: 'Transfer',
  carry_over: 'Carry-over',
  planned: 'Planned',
};
