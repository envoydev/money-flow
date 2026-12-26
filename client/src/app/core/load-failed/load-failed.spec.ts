import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../i18n/i18n';
import { LoadFailed } from './load-failed';

describe('LoadFailed', () => {
  let fixture: ComponentFixture<LoadFailed>;
  const host = (): HTMLElement => fixture.nativeElement as HTMLElement;

  beforeEach(async () => {
    localStorage.clear();
    fixture = TestBed.createComponent(LoadFailed);
    await fixture.whenStable();
  });

  it('says that something did not load and asks for it again on the button', () => {
    let retries = 0;
    fixture.componentInstance.retry.subscribe(() => retries++);

    host().querySelector('button')?.click();

    expect(host().querySelector('[role="alert"]')?.textContent).toContain('could not be loaded');
    expect(retries).toBe(1);
  });

  it('says what did not load when the page names it', async () => {
    fixture.componentRef.setInput('text', 'The totals could not be loaded.');
    await fixture.whenStable();

    expect(host().querySelector('p')?.textContent).toBe('The totals could not be loaded.');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await fixture.whenStable();

    expect(host().querySelector('button')).not.toBeNull();
    expectNoEnglish(host(), []);
    localStorage.clear();
  });
});
