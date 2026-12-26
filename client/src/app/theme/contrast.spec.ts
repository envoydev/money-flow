import { readFileSync } from 'node:fs';

type Mode = 'light' | 'dark';
type Pair = readonly [foreground: string, background: string, minimum: number];

const TOKEN =
  /--([a-z-]+):\s*(?:light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)|(#[0-9a-f]{6}))\s*;/g;

const TEXT = 4.5;
const GRAPHIC = 3;

const PAIRS: readonly Pair[] = [
  ['color-muted-text', 'color-card', TEXT],
  ['color-muted-text', 'color-ground', TEXT],
  ['color-muted-text', 'color-track', TEXT],
  ['color-heading', 'color-card', TEXT],
  ['color-heading', 'color-ground', TEXT],
  ['color-on-panel', 'color-panel', TEXT],
  ['color-on-lime', 'color-lime', TEXT],
  ['color-on-button', 'color-button', TEXT],
  ['color-danger-text', 'color-card', TEXT],
  ['color-danger-text', 'color-ground', TEXT],
  ['color-on-danger', 'color-danger-bg', TEXT],
  ['color-income-text', 'color-card', TEXT],
  ['color-income-text', 'color-ground', TEXT],
  ['color-spend-text', 'color-card', TEXT],
  ['color-spend-text', 'color-ground', TEXT],
  ['color-chart-in', 'color-card', GRAPHIC],
  ['color-chart-out', 'color-card', GRAPHIC],
  ['color-control-border', 'color-card', GRAPHIC],
  ['color-control-border', 'color-field', GRAPHIC],
];

function readTokens(): Map<string, Record<Mode, string>> {
  const source = readFileSync('src/styles.scss', 'utf8');
  const tokens = new Map<string, Record<Mode, string>>();
  for (const [, name, light, dark, single] of source.matchAll(TOKEN)) {
    tokens.set(name!, { light: light ?? single!, dark: dark ?? single! });
  }
  return tokens;
}

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function ratio(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

describe('colour tokens', () => {
  const tokens = readTokens();

  for (const mode of ['light', 'dark'] as const) {
    for (const [foreground, background, minimum] of PAIRS) {
      it(`${mode}: ${foreground} on ${background} is at least ${minimum}:1`, () => {
        const front = tokens.get(foreground);
        const back = tokens.get(background);
        expect(front, `--${foreground} is missing`).toBeDefined();
        expect(back, `--${background} is missing`).toBeDefined();
        expect(ratio(front![mode], back![mode])).toBeGreaterThanOrEqual(minimum);
      });
    }
  }
});
