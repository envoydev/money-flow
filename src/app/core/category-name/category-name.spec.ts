import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../i18n/i18n';
import { CategoryName } from './category-name';

describe('CategoryName', () => {
  afterEach(() => {
    localStorage.clear();
  });

  async function render(name: string | null): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(CategoryName);
    fixture.componentRef.setInput('name', name);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows money set aside for spending by its plain name only', async () => {
    const host = await render('pot:Cafe');

    expect(host.textContent?.trim()).toBe('Cafe');
  });

  it('shows a plain category by its name', async () => {
    const host = await render('Cafe');

    expect(host.querySelector('.name')?.textContent?.trim()).toBe('Cafe');
  });

  it('shows a sheet block by its new name', async () => {
    const host = await render('daily');

    expect(host.querySelector('.name')?.textContent?.trim()).toBe('Everyday');
  });

  it('shows a savings name without its prefix', async () => {
    const host = await render('savings:Bank');

    expect(host.querySelector('.name')?.textContent?.trim()).toBe('Bank');
  });

  it('reads in Ukrainian with no English left', async () => {
    TestBed.inject(I18n).setLang('uk');
    const host = await render('pot:ЗЗ-скриня');

    expect(host.querySelector('.name')?.textContent?.trim()).toBe('ЗЗ-скриня');
    expectNoEnglish(host);
  });
});
