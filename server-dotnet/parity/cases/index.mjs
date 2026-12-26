import { account } from './account.mjs';
import { auth } from './auth.mjs';
import { bills } from './bills.mjs';
import { budget } from './budget.mjs';
import { errors } from './errors.mjs';
import { health } from './health.mjs';
import { mails } from './mails.mjs';
import { moves } from './moves.mjs';
import { periods } from './periods.mjs';
import { records } from './records.mjs';
import { savings } from './savings.mjs';
import { staticFiles } from './static.mjs';
import { storages } from './storages.mjs';
import { totals } from './totals.mjs';
import { workbook } from './workbook.mjs';

/**
 * The groups of cases. The rounds run at the same time, each on its own pair of servers; mail is off
 * as on a new machine, except in the round that needs it.
 */
export const ROUNDS = [
  { cases: { health, errors, auth, account } },
  { cases: { storages, moves, savings, bills } },
  { cases: { periods, totals, budget, workbook, static: staticFiles } },
  { cases: { records } },
  { cases: { mails }, withMail: true },
];
