import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { NAV_ICONS } from '../icon/icons';
import { EmptyState } from './empty-state';

@Component({
  imports: [EmptyState],
  template: `<app-empty-state [icon]="icon" text="Put money aside for a goal here."
    ><button type="button">New saving</button></app-empty-state
  >`,
})
class Host {
  protected readonly icon = NAV_ICONS.savings;
}

describe('EmptyState', () => {
  it('says what the page is for and holds the one button', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;

    expect(host.querySelector('p')?.textContent).toBe('Put money aside for a goal here.');
    expect(host.querySelectorAll('button')).toHaveLength(1);
    expect(host.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
