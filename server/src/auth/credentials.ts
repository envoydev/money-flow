export const USERNAME = /^[a-z0-9._-]{3,32}$/;
export const MIN_PASSWORD = 12;
export const MAX_PASSWORD = 256;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}
