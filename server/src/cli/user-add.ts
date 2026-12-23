import { USERNAME, normalizeUsername } from '../auth/credentials.ts';
import { hashPassword } from '../auth/password.ts';
import { pgErrorOf, UNIQUE_VIOLATION } from '../http/validation.ts';
import { askNewPassword, runPasswordCommand, type PasswordDeps } from './new-password.ts';

export async function runUserAdd(argv: readonly string[], deps: PasswordDeps): Promise<number> {
  const username = normalizeUsername(argv[0] ?? '');
  if (argv.length !== 1 || !USERNAME.test(username)) {
    deps.err('usage: npm run user:add -- <username> (3-32 of a-z, 0-9, ., _, -)');
    return 1;
  }
  const password = await askNewPassword(deps);
  if (password === undefined) return 1;
  const passwordHash = await hashPassword(password);
  try {
    await deps.pool.query('INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2)', [
      username,
      passwordHash,
    ]);
  } catch (error) {
    if (pgErrorOf(error)?.code === UNIQUE_VIOLATION) {
      deps.err('username taken');
      return 1;
    }
    throw error;
  }
  const { rows } = await deps.pool.query<{ count: number }>('SELECT count(*) AS count FROM users');
  deps.out(`user ${username} created (${rows[0]?.count ?? 0} users)`);
  return 0;
}

if (import.meta.main) {
  await runPasswordCommand('user:add', runUserAdd);
}
