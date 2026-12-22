import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RefocusHeading } from './refocus-heading';

@Component({
  imports: [RefocusHeading],
  template: `
    @if (page()) {
      <div>
        <h1 tabindex="-1">ZZ-page</h1>
        <input />
        @if (card()) {
          <section>
            <h2 tabindex="-1">ZZ-card</h2>
            @if (failed()) {
              <p><button type="button" appRefocusHeading>ZZ-retry</button></p>
            }
          </section>
        }
        @if (dialog()) {
          <div role="dialog">
            <h2 tabindex="-1">ZZ-dialog</h2>
            <button type="button" appRefocusHeading class="in-dialog">ZZ-retry</button>
          </div>
        }
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class Host {
  readonly page = signal(true);
  readonly card = signal(true);
  readonly failed = signal(true);
  readonly dialog = signal(false);
}

describe('RefocusHeading', () => {
  let fixture: ComponentFixture<Host>;
  const find = <T extends HTMLElement>(selector: string): T =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(selector)!;
  const focused = (): string => {
    const active = document.activeElement;
    return active === document.body ? 'body' : (active?.textContent.trim() ?? '');
  };

  function press(selector = 'button'): void {
    const button = find<HTMLButtonElement>(selector);
    button.focus();
    button.click();
  }

  beforeEach(async () => {
    fixture = TestBed.createComponent(Host);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
  });

  afterEach(() => (fixture.nativeElement as HTMLElement).remove());

  it('gives the focus to the heading of its part when the pressed button goes away', async () => {
    press();
    fixture.componentInstance.failed.set(false);
    await fixture.whenStable();

    expect(focused()).toBe('ZZ-card');
  });

  it('goes to the page title when its part went away with it', async () => {
    press();
    fixture.componentInstance.card.set(false);
    await fixture.whenStable();

    expect(focused()).toBe('ZZ-page');
  });

  it('leaves the focus alone when the button was not pressed', async () => {
    find('button').focus();
    fixture.componentInstance.failed.set(false);
    await fixture.whenStable();

    expect(focused()).toBe('body');
  });

  it('never takes the focus from what the user moved to', async () => {
    press();
    find('input').focus();
    fixture.componentInstance.failed.set(false);
    await fixture.whenStable();

    expect(document.activeElement).toBe(find('input'));
  });

  it('moves nothing when the whole page goes away', async () => {
    press();
    fixture.componentInstance.page.set(false);
    await fixture.whenStable();

    expect(focused()).toBe('body');
  });

  it('does not reach the page behind when the dialog goes away', async () => {
    fixture.componentInstance.dialog.set(true);
    await fixture.whenStable();

    press('.in-dialog');
    fixture.componentInstance.dialog.set(false);
    await fixture.whenStable();

    expect(focused()).toBe('body');
  });
});
