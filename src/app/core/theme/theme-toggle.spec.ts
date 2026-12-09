import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18n } from '../i18n/i18n';
import { Theme } from './theme';
import { ThemeToggle } from './theme-toggle';

function systemPrefers(dark: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: dark && query.includes('dark'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

async function render(): Promise<HTMLButtonElement> {
  const fixture = TestBed.createComponent(ThemeToggle);
  await fixture.whenStable();
  return (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('ThemeToggle', () => {
  it('shows pressed on a dark system and turns the page light', async () => {
    systemPrefers(true);
    const button = await render();

    expect(button.getAttribute('aria-pressed')).toBe('true');
    button.click();
    expect(TestBed.inject(Theme).mode()).toBe('light');
  });

  it('shows not pressed on a light system and turns the page dark', async () => {
    systemPrefers(false);
    const button = await render();

    expect(button.getAttribute('aria-pressed')).toBe('false');
    button.click();
    expect(TestBed.inject(Theme).mode()).toBe('dark');
  });

  it('keeps one name in English and Ukrainian', async () => {
    systemPrefers(false);
    TestBed.inject(I18n).setLang('uk');
    const button = await render();

    expect(button.getAttribute('aria-label')).toBe('Темна тема');
  });

  it('is named Dark mode in English', async () => {
    systemPrefers(false);

    expect((await render()).getAttribute('aria-label')).toBe('Dark mode');
  });
});
