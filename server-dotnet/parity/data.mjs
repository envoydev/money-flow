import { randomBytes, scryptSync } from 'node:crypto';

export const PASSWORD = 'invented password 1';

/** A cheap hash in the stored form, so a login takes no time in a test. */
export function cheapHash(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 32, { N: 1024, r: 8, p: 1 });
  return `scrypt$10$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}

const HASH = cheapHash(PASSWORD);

/** The same invented users on both servers, so every id is equal and is compared. */
export const USERS = ['zz-alice', 'zz-bob', 'zz-empty'];

export const USERS_SQL = [
  `INSERT INTO users (name, username, password_hash)
   SELECT name, name, $2 FROM unnest($1::text[]) WITH ORDINALITY AS given(name, place) ORDER BY place`,
  [USERS, HASH],
];

export function addUser(name) {
  return ['INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2)', [name, HASH]];
}
