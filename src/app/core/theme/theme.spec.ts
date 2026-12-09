import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Theme } from './theme';

const KEY = 'money-flow.theme';

function freshTheme(): Theme {
  TestBed.resetTestingModule();
  const theme = TestBed.inject(Theme);
  TestBed.tick();
  return theme;
}

const colorScheme = (): string => document.documentElement.style.colorScheme;

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  document.documentElement.style.colorScheme = '';
});

describe('Theme', () => {
  it('follows the system by default', () => {
    expect(freshTheme().mode()).toBe('system');
    expect(colorScheme()).toBe('light dark');
  });

  it('sets dark mode and remembers it for the next visit', () => {
    const theme = freshTheme();

    theme.setMode('dark');
    TestBed.tick();

    expect(colorScheme()).toBe('dark');
    expect(freshTheme().mode()).toBe('dark');
  });

  it('reads an unknown stored mode as the system one', () => {
    localStorage.setItem(KEY, 'sepia');

    expect(freshTheme().mode()).toBe('system');
  });

  it('still switches when the storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const theme = freshTheme();

    theme.setMode('light');
    TestBed.tick();

    expect(theme.mode()).toBe('light');
    expect(colorScheme()).toBe('light');
  });
});
