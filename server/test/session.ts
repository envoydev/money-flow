import type { FastifyInstance } from 'fastify';
import type { TestUser } from './users.ts';

export interface SignedIn {
  readonly cookies: { readonly mf_session: string; readonly 'XSRF-TOKEN': string };
  readonly headers: { readonly 'x-xsrf-token': string };
}

export async function signIn(app: FastifyInstance, user: TestUser): Promise<SignedIn> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: user.username, password: user.password },
  });
  if (res.statusCode !== 200) throw new Error(`test sign-in failed with ${res.statusCode}`);
  const value = (name: string): string => res.cookies.find((c) => c.name === name)?.value ?? '';
  const xsrf = value('XSRF-TOKEN');
  return {
    cookies: { mf_session: value('mf_session'), 'XSRF-TOKEN': xsrf },
    headers: { 'x-xsrf-token': xsrf },
  };
}
