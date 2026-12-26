import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18n } from './i18n';
import { LanguageSwitch } from './language-switch';

describe('LanguageSwitch', () => {
  let fixture: ComponentFixture<LanguageSwitch>;

  const button = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;

  beforeEach(async () => {
    fixture = TestBed.createComponent(LanguageSwitch);
    await fixture.whenStable();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('offers Ukrainian, named in Ukrainian, while the page is in English', () => {
    expect(button().textContent.trim()).toBe('Українська');
    expect(button().lang).toBe('uk');
  });

  it('switches the language on a click and then offers English', async () => {
    button().click();
    await fixture.whenStable();

    expect(TestBed.inject(I18n).lang()).toBe('uk');
    expect(button().textContent.trim()).toBe('English');
    expect(button().lang).toBe('en');
  });
});
