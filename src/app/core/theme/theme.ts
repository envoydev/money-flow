import { computed, DestroyRef, DOCUMENT, effect, inject, Injectable, signal } from '@angular/core';

export type ThemeMode = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'money-flow.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';
const COLOR_SCHEMES: Readonly<Record<ThemeMode, string>> = {
  system: 'light dark',
  light: 'light',
  dark: 'dark',
};

function isMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function storedMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isMode(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

/** Light or dark through `color-scheme`, so Material's tokens and the app's switch together. */
@Injectable({ providedIn: 'root' })
export class Theme {
  readonly #document = inject(DOCUMENT);
  readonly #mode = signal<ThemeMode>(storedMode());
  readonly #query = this.#document.defaultView?.matchMedia?.(DARK_QUERY);
  readonly #systemDark = signal(this.#query?.matches ?? false);

  readonly mode = this.#mode.asReadonly();
  /** Whether the page shows dark now, whichever mode chose it. */
  readonly isDark = computed(() =>
    this.#mode() === 'system' ? this.#systemDark() : this.#mode() === 'dark',
  );

  constructor() {
    effect(() => {
      this.#document.documentElement.style.colorScheme = COLOR_SCHEMES[this.#mode()];
    });
    const onChange = (event: MediaQueryListEvent): void => this.#systemDark.set(event.matches);
    this.#query?.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() => this.#query?.removeEventListener('change', onChange));
  }

  setMode(mode: ThemeMode): void {
    this.#mode.set(mode);
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // A blocked storage keeps the choice for this visit only.
    }
  }
}
