const THOUSAND = 1000;
const TEN_THOUSAND = 10_000;

/** A value axis tick in whole units, with a k from a thousand and one decimal below ten thousand. */
export function axisText(minor: number, exponent: number): string {
  const units = Math.round(minor / 10 ** exponent);
  if (units < THOUSAND) return String(units);
  const thousands =
    units < TEN_THOUSAND ? Math.round((units * 10) / THOUSAND) / 10 : Math.round(units / THOUSAND);
  return `${thousands}k`;
}
