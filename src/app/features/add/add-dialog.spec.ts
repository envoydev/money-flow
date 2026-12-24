import { Location } from '@angular/common';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CURRENCIES, aCategory, aPeriod, aRecord, aStorage } from '../../../testing/api-fixtures';
import { App } from '../../app';
import { appConfig } from '../../app.config';
import { AddOpener } from '../../core/add-opener';
import type { Names, PeriodList } from '../../core/api/api-types';
import { Session } from '../../core/auth/session';

const ME_URL = '/api/auth/me';
const USER = { id: 1, username: 'ada', name: 'Ada Lovelace' };
const PERIOD_START = '2026-11-16';
const LIST: PeriodList = {
  periods: [aPeriod({ start: PERIOD_START, end: '2026-12-15' })],
  current: { start: PERIOD_START, end: '2026-12-15' },
};
const BUDGET = { month: '2026-11', period: { start: PERIOD_START, end: '2026-12-15' }, lines: [] };
const NAMES: Names = {
  categories: [aCategory('daily', 'sheet'), aCategory('savings:Bank savings', 'savings')],
  labels: [],
};

describe('The Add dialog over a page', () => {
  let fixture: ComponentFixture<App>;
  let http: HttpTestingController;
  let bodies: Record<string, object>;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const dialog = () => document.querySelector('app-add-dialog');
  const pageAdd = () => root().querySelector<HTMLButtonElement>('app-page-header button.add')!;
  const buttonNamed = (name: string) =>
    Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent.trim() === name,
    );

  // Each load is answered once it is in flight; whenStable would wait on the open requests.
  async function answer(counts: Record<string, number>): Promise<void> {
    const left = { ...counts };
    await vi.waitFor(
      () => {
        TestBed.tick();
        for (const url of Object.keys(left)) {
          for (const req of http.match((candidate) => candidate.url === url)) {
            req.flush(bodies[url] ?? {});
            left[url] = (left[url] ?? 0) - 1;
          }
        }
        expect(Object.values(left).filter((count) => count > 0)).toEqual([]);
      },
      { timeout: 5000 },
    );
  }

  const dialogLoads = {
    '/api/currencies': 1,
    '/api/storages': 1,
    '/api/names': 1,
    '/api/savings': 1,
    '/api/budget': 1,
  };

  async function openBudget(): Promise<void> {
    void TestBed.inject(Router).navigateByUrl('/budget');
    (await vi.waitFor(() => http.expectOne(ME_URL))).flush({ user: USER });
    await answer({ '/api/periods': 1, '/api/currencies': 1, '/api/names': 1, '/api/budget': 1 });
    fixture.detectChanges();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(pageAdd()).toBeTruthy();
    });
  }

  async function openDialogFromPage(): Promise<void> {
    pageAdd().focus();
    pageAdd().click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await answer(dialogLoads);
    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.querySelector('#add-amount')).not.toBeNull();
    });
  }

  function type(id: string, value: string): void {
    const input = document.querySelector<HTMLInputElement>(`#${id}`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
    TestBed.tick();
  }

  const pressEscape = () =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  beforeEach(() => {
    bodies = {
      '/api/periods': LIST,
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [aStorage({ id: 3, name: 'ZZ-card' })] },
      '/api/names': NAMES,
      '/api/savings': { items: [] },
      '/api/budget': BUDGET,
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 9, 0));
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(App);
    document.body.appendChild(root());
  });

  afterEach(() => {
    TestBed.inject(AddOpener).close();
    root().remove();
    document.cookie = 'XSRF-TOKEN=; path=/; max-age=0';
    vi.useRealTimers();
    localStorage.clear();
    http.verify();
  });

  it('opens from Add on /budget, closes after Save, stays on /budget and reloads the page', async () => {
    await openBudget();
    await openDialogFromPage();
    expect(dialog()?.querySelector('h2#add-title')?.textContent).toContain('Add a transaction');

    type('add-amount', '12');
    document
      .querySelector('app-add-form form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    const save = await vi.waitFor(() => http.expectOne('/api/records'));
    expect(save.request.method).toBe('POST');
    save.flush(aRecord({ id: 9 }), { status: 201, statusText: 'Created' });

    await vi.waitFor(() => {
      TestBed.tick();
      expect(dialog()).toBeNull();
    });
    expect(TestBed.inject(Router).url).toBe('/budget');
    const reload = await vi.waitFor(() =>
      http.expectOne((req) => req.url === '/api/budget' && req.params.get('day') === PERIOD_START),
    );
    reload.flush(BUDGET);
    // A saved record can name a new category or open a period, so both are read again.
    await answer({ '/api/periods': 1, '/api/names': 1 });
    await vi.waitFor(() =>
      expect(document.querySelector('.cdk-live-announcer-element')?.textContent).toBe('Saved'),
    );
  });

  it('closes a form with nothing typed on Escape and gives focus back to Add', async () => {
    await openBudget();
    await openDialogFromPage();

    pressEscape();

    await vi.waitFor(() => {
      TestBed.tick();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(pageAdd());
    });
  });

  it('opens one dialog when Add is pressed twice before it has loaded', async () => {
    await openBudget();
    pageAdd().click();
    TestBed.tick();
    pageAdd().click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await answer(dialogLoads);

    expect(document.querySelectorAll('app-add-dialog')).toHaveLength(1);
  });

  it('closes when the session ends, and stays out of the way of the login page', async () => {
    await openBudget();
    await openDialogFromPage();
    type('add-amount', '7');

    TestBed.inject(Session).signOut();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(dialog()).toBeNull();
    });
  });

  it('asks before the browser Back closes a typed form', async () => {
    await openBudget();
    TestBed.inject(Location).go('/budget', 'step=2');
    await openDialogFromPage();
    type('add-amount', '7');

    TestBed.inject(Location).back();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.querySelector('#add-discard-text')).not.toBeNull();
    });

    expect(dialog()).not.toBeNull();
    expect(TestBed.inject(Location).path()).toBe('/budget?step=2');
    buttonNamed('Close without saving')?.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(TestBed.inject(Location).path()).toBe('/budget?step=2');
    await vi.waitFor(() =>
      expect(TestBed.inject(Location).getState() ?? {}).not.toHaveProperty('addForm'),
    );
  });

  it('goes to Accounts from the Move form, and Back returns to the page', async () => {
    // The app start does this; without it the router does not hear Back.
    TestBed.inject(Router).setUpLocationChangeListener();
    bodies['/api/storages'] = { items: [] };
    await openBudget();
    await openDialogFromPage();
    Array.from(document.querySelectorAll<HTMLButtonElement>('app-add-form .kind'))
      .find((button) => button.textContent.trim() === 'Move')
      ?.click();
    TestBed.tick();
    const link = await vi.waitFor(() => {
      TestBed.tick();
      const found = document.querySelector<HTMLAnchorElement>('app-move-tab a');
      expect(found).not.toBeNull();
      return found;
    });

    link?.click();
    await vi.waitFor(
      () => {
        TestBed.tick();
        expect(dialog()).toBeNull();
        expect(TestBed.inject(Router).url).toBe('/accounts');
      },
      { timeout: 5000 },
    );
    // A late Back of the closed dialog would leave the page again.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(TestBed.inject(Router).url).toBe('/accounts');

    TestBed.inject(Location).back();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/budget'));
    expect(TestBed.inject(Location).getState() ?? {}).not.toHaveProperty('addForm');
    await vi.waitFor(() => {
      TestBed.tick();
      expect(root().querySelector('app-budget-page')).not.toBeNull();
    });
    http.match(() => true);
  });

  it('closes an untouched form on the browser Back and stays on the page', async () => {
    await openBudget();
    TestBed.inject(Location).go('/budget', 'step=2');
    await openDialogFromPage();

    TestBed.inject(Location).back();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(dialog()).toBeNull();
    });

    expect(TestBed.inject(Location).path()).toBe('/budget?step=2');
  });

  it('asks before an accidental close of a typed form, and keeps it on Keep editing', async () => {
    await openBudget();
    await openDialogFromPage();
    type('add-amount', '7');

    pressEscape();
    TestBed.tick();
    expect(document.querySelector('#add-discard-text')?.textContent).toContain(
      'Close without saving? What you typed is lost.',
    );

    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.activeElement).toBe(buttonNamed('Keep editing'));
    });

    buttonNamed('Keep editing')?.click();
    TestBed.tick();
    expect(dialog()).not.toBeNull();
    expect(document.querySelector<HTMLInputElement>('#add-amount')?.value).toBe('7');

    pressEscape();
    TestBed.tick();
    buttonNamed('Close without saving')?.click();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(dialog()).toBeNull();
    });
    http.expectNone('/api/records');
  });

  it('asks on Escape when only the hidden Move tab holds a typed amount', async () => {
    await openBudget();
    await openDialogFromPage();
    buttonNamed('Move')!.click();
    TestBed.tick();
    type('move-from-amount', '5');
    buttonNamed('Spend')!.click();
    TestBed.tick();
    (document.activeElement as HTMLElement).blur();

    pressEscape();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.activeElement).toBe(buttonNamed('Keep editing'));
    });
    buttonNamed('Keep editing')?.click();
    TestBed.tick();

    expect(dialog()).not.toBeNull();
    expect(document.activeElement).toBe(document.querySelector('#add-amount'));
  });

  it('gives the focus back to the field it came from on Keep editing', async () => {
    await openBudget();
    await openDialogFromPage();
    type('add-amount', '7');
    const note = document.querySelector<HTMLSelectElement>('#add-currency')!;
    note.focus();

    pressEscape();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.activeElement).toBe(buttonNamed('Keep editing'));
    });
    buttonNamed('Keep editing')?.click();
    TestBed.tick();

    expect(document.activeElement).toBe(note);
  });

  async function focusIsOnKeep(): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.activeElement).toBe(buttonNamed('Keep editing'));
    });
  }

  it('moves the focus to Keep editing again on a second Escape, then back to the field', async () => {
    await openBudget();
    await openDialogFromPage();
    type('add-amount', '7');
    pressEscape();
    await focusIsOnKeep();
    const currency = document.querySelector<HTMLSelectElement>('#add-currency')!;
    currency.focus();

    pressEscape();
    await focusIsOnKeep();
    buttonNamed('Keep editing')?.click();
    TestBed.tick();

    expect(document.activeElement).toBe(currency);
  });

  it.each([
    ['Spend', 'add-amount', 'Move', 'app-move-tab'],
    ['Move', 'move-from-amount', 'Spend', '.fields'],
  ])('skips the hidden %s field it came from on Keep editing', async (from, id, to, visible) => {
    await openBudget();
    await openDialogFromPage();
    buttonNamed(from)!.click();
    TestBed.tick();
    type(id, '7');
    document.querySelector<HTMLInputElement>(`#${id}`)!.focus();
    pressEscape();
    await focusIsOnKeep();

    buttonNamed(to)!.click();
    // The tab gives its own amount the focus first; then the user goes to the question.
    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.activeElement?.closest(visible)).not.toBeNull();
    });
    buttonNamed('Keep editing')?.focus();
    buttonNamed('Keep editing')?.click();
    TestBed.tick();

    expect(document.activeElement?.closest(visible)).not.toBeNull();
  });

  it('gives the focus to a field of the open Move tab on Keep editing', async () => {
    await openBudget();
    await openDialogFromPage();
    buttonNamed('Move')!.click();
    TestBed.tick();
    type('move-from-amount', '5');
    (document.activeElement as HTMLElement).blur();

    pressEscape();
    await focusIsOnKeep();
    buttonNamed('Keep editing')?.click();
    TestBed.tick();

    expect(document.activeElement?.closest('app-move-tab')).not.toBeNull();
  });

  it('gives the focus to the first field on Keep editing when it came from outside the form', async () => {
    await openBudget();
    await openDialogFromPage();
    type('add-amount', '7');
    (document.activeElement as HTMLElement).blur();

    pressEscape();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.activeElement).toBe(buttonNamed('Keep editing'));
    });
    buttonNamed('Keep editing')?.click();
    TestBed.tick();

    expect(document.activeElement).toBe(document.querySelector('#add-amount'));
  });

  it('cannot be left while its save runs, and closes after the answer', async () => {
    await openBudget();
    TestBed.inject(Location).go('/budget', 'step=2');
    await openDialogFromPage();
    type('add-amount', '7');
    pressEscape();
    TestBed.tick();
    document
      .querySelector('app-add-form form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const save = await vi.waitFor(() => http.expectOne('/api/records'));
    TestBed.tick();
    expect(document.querySelector('#add-discard-text')).toBeNull();

    document.querySelector<HTMLButtonElement>('app-add-form .close')?.click();
    pressEscape();
    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
    TestBed.inject(Location).back();
    await new Promise((resolve) => setTimeout(resolve, 50));
    TestBed.tick();

    expect(dialog()).not.toBeNull();
    expect(document.querySelector('#add-discard-text')).toBeNull();
    expect(TestBed.inject(Location).getState()).toHaveProperty('addForm');

    save.flush(aRecord({ id: 9 }), { status: 201, statusText: 'Created' });
    await vi.waitFor(() => {
      TestBed.tick();
      expect(dialog()).toBeNull();
    });
    expect(TestBed.inject(Location).path()).toBe('/budget?step=2');
    await answer({ '/api/periods': 1, '/api/names': 1, '/api/budget': 1 });
  });

  it('opens the form on Move with the saving of the request', async () => {
    await openBudget();
    TestBed.inject(AddOpener).open({ tab: 'move', saving: 'savings:Bank savings' });
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await answer(dialogLoads);

    await vi.waitFor(() => {
      TestBed.tick();
      expect(document.querySelector<HTMLSelectElement>('#move-saving')?.value).toBe(
        'savings:Bank savings',
      );
    });
    const pressed = document.querySelector('.add-form > .kinds .kind[aria-pressed="true"]');
    expect(pressed?.textContent.trim()).toBe('Move');
  });
});
