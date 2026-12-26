import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ProgressRow } from './progress-row';

@Component({
  imports: [ProgressRow],
  template: `<app-progress-row [percent]="percent()" [over]="over()" label="Food, 40% spent">
    <span>Food</span><b end>400.00</b>
  </app-progress-row>`,
})
class Host {
  readonly percent = signal<number | null>(40);
  readonly over = signal(false);
}

describe('ProgressRow', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    return { fixture, host, bar: () => host.querySelector<HTMLElement>('[role=progressbar]') };
  }

  it('names the bar and fills it to the percent', async () => {
    const { bar, host } = await render();

    expect(bar()?.getAttribute('aria-label')).toBe('Food, 40% spent');
    expect(bar()?.getAttribute('aria-valuenow')).toBe('40');
    expect(bar()?.querySelector<HTMLElement>('.fill')?.style.inlineSize).toBe('40%');
    expect(host.textContent).toContain('400.00');
  });

  it('never fills past the track, below 0 or above 100', async () => {
    const { fixture, bar } = await render();

    fixture.componentInstance.percent.set(174);
    await fixture.whenStable();
    expect(bar()?.getAttribute('aria-valuenow')).toBe('100');

    fixture.componentInstance.percent.set(-5);
    await fixture.whenStable();
    expect(bar()?.getAttribute('aria-valuenow')).toBe('0');
  });

  it('shows no bar when there is nothing to measure against', async () => {
    const { fixture, bar, host } = await render();

    fixture.componentInstance.percent.set(null);
    await fixture.whenStable();

    expect(bar()).toBeNull();
    expect(host.textContent).toContain('Food');
  });

  it('marks a row that is over', async () => {
    const { fixture, bar } = await render();

    fixture.componentInstance.over.set(true);
    await fixture.whenStable();

    expect(bar()?.classList).toContain('over');
  });
});
