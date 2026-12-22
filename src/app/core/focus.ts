import { Injector, afterNextRender } from '@angular/core';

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
  afterNextRender(() => focusFirst(host, selectors), { injector });
}

/** The same, unless the user already put the focus on something else. */
export function focusAfterRenderIfLost(
  host: HTMLElement,
  injector: Injector,
  ...selectors: readonly string[]
): void {
  afterNextRender(
    () => {
      const active = document.activeElement;
      if (active === null || active === document.body) focusFirst(host, selectors);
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
