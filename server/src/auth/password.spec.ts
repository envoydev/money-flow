import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password.ts';

describe('password hashing', () => {
  it('verifies the password it hashed', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(await verifyPassword(stored, 'correct horse battery')).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(await verifyPassword(stored, 'correct horse batterz')).toBe(false);
  });

  it('salts each hash, so two hashes of one password differ', async () => {
    const [first, second] = await Promise.all([
      hashPassword('same password here'),
      hashPassword('same password here'),
    ]);
    expect(first).not.toBe(second);
  });

  it('stores the OWASP scrypt parameters in the hash', async () => {
    expect(await hashPassword('correct horse battery')).toMatch(/^scrypt\$15\$8\$3\$/);
  });

  it.each(['', 'plain', 'scrypt$15$8$3$onlysalt', 'scrypt$40$8$3$c2FsdA==$aGFzaA==', 'bcrypt$x'])(
    'returns false without throwing for the malformed stored hash %j',
    async (stored) => {
      await expect(verifyPassword(stored, 'anything at all')).resolves.toBe(false);
    },
  );
});
