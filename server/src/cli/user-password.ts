import { USERNAME, normalizeUsername } from '../auth/credentials.ts';
import { hashPassword } from '../auth/password.ts';
import { changePassword, findLoginUser } from '../auth/sessions.ts';
import { askNewPassword, runPasswordCommand, type PasswordDeps } from './new-password.ts';

export async function runUserPassword(
  argv: readonly string[],
  deps: PasswordDeps,
): Promise<number> {
  const username = normalizeUsername(argv[0] ?? '');
  if (argv.length !== 1 || !USERNAME.test(username)) {
    deps.err('usage: npm run user:password -- <username>');
    return 1;
  }
  const user = await findLoginUser(deps.pool, username);
  if (!user) {
    deps.err(`no user ${username}`);
    return 1;
  }
  const password = await askNewPassword(deps);
  if (password === undefined) return 1;
  const { ended, emailRemoved } = await changePassword(
    deps.pool,
    user.id,
    await hashPassword(password),
  );
  deps.out(`password of ${username} changed, ${ended} sessions ended`);
  if (emailRemoved) deps.out(`the email of ${username} is removed, save it again in Settings`);
  return 0;
}

if (import.meta.main) {
  await runPasswordCommand('user:password', runUserPassword);
}
