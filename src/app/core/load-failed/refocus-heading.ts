import { ApplicationRef, DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { focusAfterRenderIfLost } from '../focus';

const TITLE = 'h1[tabindex="-1"]';
const HEADING = `${TITLE}, h2[tabindex="-1"]`;

/**
 * Goes on a button that its own success removes, such as 'Try again': once a pressed one is gone,
 * the heading of the part it stood in takes the lost focus.
 */
@Directive({ selector: '[appRefocusHeading]', host: { '(click)': 'remember()' } })
export class RefocusHeading {
  readonly #button = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly #app = inject(ApplicationRef);
  /** Read at the press: by the time the button is destroyed it may be out of the page. */
  #headings: readonly HTMLElement[] = [];

  constructor() {
    inject(DestroyRef).onDestroy(() => this.#refocus());
  }

  protected remember(): void {
    this.#headings = headingsAround(this.#button);
  }

  #refocus(): void {
    const headings = this.#headings;
    if (headings.length === 0 || this.#app.destroyed) return;
    // The application's injector: the button's own one is going away with it.
    focusAfterRenderIfLost(
      () => headings.find((heading) => heading.isConnected)?.parentElement,
      this.#app.injector,
      HEADING,
    );
  }
}

/**
 * The nearest heading, then the page title in case the retry takes the nearest one away. A dialog
 * ends the search, so a closing dialog never sends the focus to the page behind it.
 */
function headingsAround(button: HTMLElement): HTMLElement[] {
  let nearest: HTMLElement | null = null;
  for (let part = button.parentElement; part !== null; part = part.parentElement) {
    nearest ??= part.querySelector<HTMLElement>(HEADING);
    const title = part.querySelector<HTMLElement>(TITLE);
    if (title !== null) return [nearest ?? title, title];
    if (part.matches('[role="dialog"]')) break;
  }
  return nearest === null ? [] : [nearest];
}
