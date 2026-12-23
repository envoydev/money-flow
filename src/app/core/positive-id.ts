const ID_PATTERN = /^[1-9]\d{0,15}$/;

/** A database id from an address, or `undefined` when the text is not one. */
export function positiveId(raw: string | null | undefined): number | undefined {
  return raw !== null && raw !== undefined && ID_PATTERN.test(raw) ? Number(raw) : undefined;
}
