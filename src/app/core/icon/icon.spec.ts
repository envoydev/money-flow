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
    ['income', 'money-bill-wave'],
    ['carry_over', 'rotate'],
    ['mandatory', 'file-invoice'],
    ['planned', 'calendar-check'],
    ['subscriptions', 'repeat'],
    ['daily', 'cart-shopping'],
    ['personal', 'user'],
    ['apartment', 'building'],
    ['cash_ledger', 'wallet'],
    ['pot', 'piggy-bank'],
    ['pot:ZZ-a', 'piggy-bank'],
    ['savings:ZZ-USD', 'vault'],
    ['ZZ-Car', 'tag'],
    [null, 'circle-question'],
  ] as const)('gives %s the %s icon', (name, iconName) => {
    expect(categoryIcon(name).iconName).toBe(iconName);
  });

  it('gives a pot the same definition the package exports', () => {
    expect(categoryIcon('pot')).toBe(faPiggyBank);
  });
});
