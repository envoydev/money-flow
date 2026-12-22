import { faCartShopping, faMugHot, faPiggyBank, faTag } from '@fortawesome/free-solid-svg-icons';
import { describe, expect, it } from 'vitest';
import { CATEGORY_ICONS, categoryIcon } from './icons';

describe('categoryIcon', () => {
  it('shows the icon a user picked for their own category or pot', () => {
    expect(categoryIcon('ZZ-cafe', 'mug-hot')).toBe(faMugHot);
    expect(categoryIcon('pot:ZZ-cafe', 'mug-hot')).toBe(faMugHot);
  });

  it.each(['no-such-icon', 'constructor', null, undefined])(
    'shows the default for the key %j',
    (key) => {
      expect(categoryIcon('ZZ-cafe', key)).toBe(faTag);
      expect(categoryIcon('pot:ZZ-cafe', key)).toBe(faPiggyBank);
    },
  );

  it('shows the default for a category named after a built-in property', () => {
    expect(categoryIcon('constructor')).toBe(faTag);
  });

  it('keeps the icon of a workbook category', () => {
    expect(categoryIcon('daily', 'mug-hot')).toBe(faCartShopping);
  });

  it('offers only keys the server accepts', () => {
    const keys = Object.keys(CATEGORY_ICONS);

    expect(keys).toHaveLength(20);
    expect(keys.filter((key) => !/^[a-z-]{1,40}$/.test(key))).toEqual([]);
  });
});
