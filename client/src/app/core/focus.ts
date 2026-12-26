import { DestroyRef, Injector, afterNextRender } from '@angular/core';

export function focusFirstInvalid(host: HTMLElement, injector: Injector): void {
  afterNextRender(() => host.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), {
    injector,
  });
}

/** Keeps the keyboard in place when the control it was on left the page: the first match takes the focus. */
export function focusAfterRender(
  host: HTMLElement,
  injector: Injector,
  ...selectors: readonly string[]
): void {
  if (injector.get(DestroyRef).destroyed) return;
  afterNextRender(() => focusFirst(host, selectors), { injector });
}

/**
 * The same, unless the user already put the focus on something else. A host that only the render
 * can name comes as a function.
 */
export function focusAfterRenderIfLost(
  host: HTMLElement | (() => HTMLElement | null | undefined),
  injector: Injector,
  ...selectors: readonly string[]
): void {
  // A page left while its request ran has no next render, and Angular throws on asking for one.
  if (injector.get(DestroyRef).destroyed) return;
  afterNextRender(
    () => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      const within = typeof host === 'function' ? host() : host;
      if (within) focusFirst(within, selectors);
    },
    { injector },
  );
}

function focusFirst(host: HTMLElement, selectors: readonly string[]): void {
  for (const selector of selectors) {
    const found = host.querySelector<HTMLElement>(selector);
    if (found === null) continue;
    found.focus();
    return;
  }
}
