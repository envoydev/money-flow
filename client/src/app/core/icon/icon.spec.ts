import { TestBed } from '@angular/core/testing';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { faPiggyBank, faTag } from '@fortawesome/free-solid-svg-icons';
import { describe, expect, it } from 'vitest';
import { Icon } from './icon';
import { categoryIcon } from './icons';

describe('Icon', () => {
  async function render(icon: IconDefinition): Promise<SVGSVGElement> {
    const fixture = TestBed.createComponent(Icon);
    fixture.componentRef.setInput('icon', icon);
    await fixture.whenStable();
    const svgs = (fixture.nativeElement as HTMLElement).querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    return svgs[0] as SVGSVGElement;
  }

  it('draws the definition as an svg hidden from screen readers', async () => {
    const svg = await render(faTag);
    const [width, height, , , path] = faTag.icon;

    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${width} ${height}`);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('path')?.getAttribute('d')).toBe(path);
  });

  it('draws every path of a two-path definition', async () => {
    const twoPaths: IconDefinition = {
      prefix: 'fas',
      iconName: 'tag',
      icon: [10, 20, [], 'f000', ['M0 0', 'M1 1']],
    };

    const svg = await render(twoPaths);

    expect(Array.from(svg.querySelectorAll('path'), (p) => p.getAttribute('d'))).toEqual([
      'M0 0',
      'M1 1',
    ]);
  });
});

describe('categoryIcon', () => {
  it.each([
    ['income', 'sheet', 'money-bill-wave'],
    ['carry_over', 'sheet', 'rotate'],
    ['mandatory', 'sheet', 'file-invoice'],
    ['planned', 'sheet', 'calendar-check'],
    ['subscriptions', 'sheet', 'repeat'],
    ['daily', 'sheet', 'cart-shopping'],
    ['personal', 'sheet', 'user'],
    ['apartment', 'sheet', 'building'],
    ['cash_ledger', 'sheet', 'wallet'],
    ['pot', 'pot', 'piggy-bank'],
    ['ZZ-a', 'pot', 'piggy-bank'],
    ['ZZ-USD', 'savings', 'vault'],
    ['ZZ-Car', 'custom', 'tag'],
    [null, null, 'circle-question'],
  ] as const)('gives %s of the kind %s the %s icon', (name, kind, iconName) => {
    expect(categoryIcon(name, kind).iconName).toBe(iconName);
  });

  it('gives a pot the same definition the package exports', () => {
    expect(categoryIcon('pot', 'pot')).toBe(faPiggyBank);
  });
});
