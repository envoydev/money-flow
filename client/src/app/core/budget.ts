/** Spent over planned as a whole percent, 0 to 100; minor units keep it integer math. */
export function spentPercent(plannedMinor: number | null, spentMinor: number): number {
  if (plannedMinor === null || plannedMinor <= 0) return 0;
  return Math.min(100, Math.max(0, Math.floor((spentMinor * 100) / plannedMinor)));
}
