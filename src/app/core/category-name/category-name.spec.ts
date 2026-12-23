import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aCategory } from '../../../testing/api-fixtures';
import { knowNames } from '../../../testing/known-names';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../i18n/i18n';
import { CategoryName } from './category-name';

describe('CategoryName', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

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

  it('shows a sheet category by its new name', async () => {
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

  it('shows the Ukrainian name in the Ukrainian view only', async () => {
    await knowNames({ categories: [aCategory('pot:ZZ-Car', 'pot', null, 'ЗЗ-авто')] });
    const host = await render('pot:ZZ-Car');
    expect(host.textContent?.trim()).toBe('ZZ-Car');

    TestBed.inject(I18n).setLang('uk');
    TestBed.tick();

    expect(host.textContent?.trim()).toBe('ЗЗ-авто');
  });
});
