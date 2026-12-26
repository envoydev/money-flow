import { errors } from './errors.mjs';
import { health } from './health.mjs';

/** The groups of cases, in the order in which they run, with mail off as on a new machine. */
export const CASES = { health, errors };

/** The groups that need the mail settings; they run on servers of their own. */
export const MAIL_CASES = {};
