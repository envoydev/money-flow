import type { Names } from '../api/api-types';

/** The icon key a user picked for a category, by the category's stored name. */
export type PickedIcons = ReadonlyMap<string, string>;

export const NO_PICKED_ICONS: PickedIcons = new Map();

export function pickedIcons(names: Names | undefined): PickedIcons {
  return new Map(
    names?.categories.flatMap(({ name, icon }) => (icon === null ? [] : [[name, icon] as const])),
  );
}
