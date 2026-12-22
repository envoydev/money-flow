import { axisText } from './axis-text';

describe('axisText', () => {
  it.each([
    [0, '0'],
    [99900, '999'],
    [99960, '1k'],
    [100000, '1k'],
    [250000, '2.5k'],
    [500000, '5k'],
    [996000, '10k'],
    [1250000, '13k'],
  ])('writes %i minor units as %s', (minor, text) => {
    expect(axisText(minor, 2)).toBe(text);
  });

  it('reads a currency with no decimals as whole units', () => {
    expect(axisText(2500, 0)).toBe('2.5k');
  });
});
