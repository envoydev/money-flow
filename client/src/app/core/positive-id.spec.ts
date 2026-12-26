import { positiveId } from './positive-id';

describe('positiveId', () => {
  it.each([
    ['1', 1],
    ['907', 907],
  ])('reads %s as an id', (raw, id) => {
    expect(positiveId(raw)).toBe(id);
  });

  it.each(['', '0', '-3', '1.5', '07', 'seven', '12345678901234567', null, undefined])(
    'refuses %s',
    (raw) => {
      expect(positiveId(raw)).toBeUndefined();
    },
  );
});
