import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aCategory, aStorage } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { AddPage } from './add-page';

@Component({ template: '' })
class Blank {}

describe('AddPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const url = (): string => TestBed.inject(Router).url;
  const button = (name: string): HTMLButtonElement | undefined =>
    Array.from(root().querySelectorAll('button')).find((b) => b.textContent.trim() === name);

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function open(): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/add');
    const bodies: Record<string, object> = {
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [aStorage({ id: 3, name: 'ZZ-card' })] },
      '/api/names': { categories: [aCategory('daily', 'sheet')], labels: [] },
      '/api/savings': { items: [] },
      '/api/budget': {
        month: '2026-11',
        period: { start: '2026-11-16', end: '2026-12-15' },
        lines: [],
      },
    };
    for (const path of Object.keys(bodies)) {
      const request = await vi.waitFor(() => {
        TestBed.tick();
        return http.expectOne((req) => req.url === path);
      });
      request.flush(bodies[path]!);
    }
    await settle();
  }

  async function typeAmount(value: string): Promise<void> {
    const input = root().querySelector<HTMLInputElement>('#add-amount')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  async function close(): Promise<void> {
    root().querySelector<HTMLButtonElement>('.close')?.click();
    await settle();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'add', component: AddPage },
          { path: '', component: Blank },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('leaves at once when nothing is typed', async () => {
    await open();

    await close();

    await vi.waitFor(() => expect(url()).toBe('/'));
  });

  it('asks before it leaves a typed form', async () => {
    await open();
    await typeAmount('7');

    await close();

    expect(url()).toBe('/add');
    expect(root().textContent).toContain('Close without saving? What you typed is lost.');
    button('Keep editing')?.click();
    await settle();
    expect(root().textContent).not.toContain('Close without saving?');

    await close();
    button('Close without saving')?.click();
    await vi.waitFor(() => expect(url()).toBe('/'));
  });

  it('moves the focus to Keep editing again when X is pressed with the question open', async () => {
    await open();
    document.body.appendChild(harness.fixture.nativeElement as HTMLElement);
    await typeAmount('7');
    await close();
    await vi.waitFor(() => expect(document.activeElement).toBe(button('Keep editing')));
    root().querySelector<HTMLInputElement>('#add-amount')!.focus();

    await close();

    expect(document.activeElement).toBe(button('Keep editing'));
  });

  it('keeps a label typed but not added through the Move tab, and asks before leaving', async () => {
    await open();
    const box = (): HTMLInputElement => root().querySelector<HTMLInputElement>('#add-labels')!;
    box().value = 'ZZ-tag';
    box().dispatchEvent(new Event('input'));
    await settle();
    button('Move')!.click();
    await settle();

    await close();
    expect(root().querySelector('app-discard-ask')).not.toBeNull();
    button('Spend')!.click();
    await settle();

    expect(box().value).toBe('ZZ-tag');
  });

  it('gives the focus to the amount again on the way back from the Move tab', async () => {
    await open();
    document.body.appendChild(harness.fixture.nativeElement as HTMLElement);
    button('Move')!.click();
    await settle();
    button('Spend')!.click();
    await settle();

    expect(document.activeElement).toBe(root().querySelector('#add-amount'));
  });

  it('asks when only the hidden Move tab holds a typed amount', async () => {
    await open();
    button('Move')!.click();
    await settle();
    const amount = root().querySelector<HTMLInputElement>('#move-from-amount')!;
    amount.value = '5';
    amount.dispatchEvent(new Event('input'));
    await settle();
    button('Spend')!.click();
    await settle();

    await close();

    expect(url()).toBe('/add');
    expect(root().querySelector('app-discard-ask')).not.toBeNull();
  });

  it('asks in Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open();
    await typeAmount('7');

    await close();

    expectNoEnglish(root().querySelector<HTMLElement>('app-discard-ask')!, []);
  });
});
