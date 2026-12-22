import { TestBed } from '@angular/core/testing';
import { BarChart, type BarGroup, type BarSeries } from './bar-chart';

const SERIES: readonly BarSeries[] = [
  { name: 'In', tone: 'in' },
  { name: 'Out', tone: 'out' },
];

function group(label: string, ...amounts: number[]): BarGroup {
  return { label, values: amounts.map((amount) => ({ amount, text: `${amount}.00 UAH` })) };
}

describe('BarChart', () => {
  function render(groups: readonly BarGroup[]): HTMLElement {
    const fixture = TestBed.createComponent(BarChart);
    fixture.componentRef.setInput('series', SERIES);
    fixture.componentRef.setInput('groups', groups);
    fixture.componentRef.setInput('caption', 'Cash flow');
    fixture.componentRef.setInput('axisText', (value: number) => `${value} k`);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const heights = (root: HTMLElement): string[] =>
    [...root.querySelectorAll<HTMLElement>('.bar')].map((bar) => bar.style.blockSize);

  it('draws the largest value full height and the others in proportion', () => {
    const root = render([group('A', 200, 50)]);

    expect(heights(root)).toEqual(['100%', '25%']);
  });

  it('draws no bar for zero and for a negative total', () => {
    const root = render([group('A', 80, 0), group('B', -30, 40)]);

    expect(heights(root)).toEqual(['100%', '0%', '0%', '50%']);
  });

  it('draws no bar when every value is zero', () => {
    const root = render([group('A', 0, 0)]);

    expect(heights(root)).toEqual(['0%', '0%']);
  });

  it('puts no list role around the picture of each period', () => {
    const root = render([group('A', 200, 50)]);

    expect(root.querySelector('ul, [role="list"]')).toBeNull();
  });

  it('gives each period its values to a keyboard and a screen reader', () => {
    const root = render([group('A', 200, 50)]);

    const first = root.querySelector('.group');
    expect(first?.getAttribute('tabindex')).toBe('0');
    expect(first?.getAttribute('aria-label')).toBe('A: In 200.00 UAH, Out 50.00 UAH');
    expect(root.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Cash flow');
    expect(root.querySelector('table')).toBeNull();
    expect(root.textContent).toContain('200 k');
  });
});
