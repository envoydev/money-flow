import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatCheckboxHarness } from '@angular/material/checkbox/testing';
import { CURRENCIES, aStorage } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Storage } from '../../core/api/api-types';
import { I18n } from '../../core/i18n/i18n';
import { AccountForm } from './account-form';

describe('AccountForm', () => {
  let fixture: ComponentFixture<AccountForm>;
  let http: HttpTestingController;
  let host: HTMLElement;
  let created: Storage[];

  async function tick(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function create(): Promise<void> {
    fixture = TestBed.createComponent(AccountForm);
    fixture.componentRef.setInput('currencies', CURRENCIES);
    created = [];
    fixture.componentInstance.created.subscribe((s) => created.push(s));
    host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);
    await tick();
  }

  const byId = (id: string): HTMLInputElement | HTMLSelectElement =>
    host.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
  const text = (): string => host.textContent;
  const alertText = (): string | undefined => host.querySelector('[role="alert"]')?.textContent;

  async function type(id: string, value: string): Promise<void> {
    const element = byId(id);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await tick();
  }

  async function click(word: string): Promise<void> {
    [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === word)!.click();
    await tick();
  }

  async function submit(): Promise<void> {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    host.remove();
    http.verify();
    localStorage.clear();
  });

  it('sends the name, the kind and each opening in minor units, a debt negative', async () => {
    await create();
    await type('account-name', 'ZZ-Vault');
    await type('account-kind', 'vault');
    await click('Add opening amount');
    await type('opening-currency-0', 'USD');
    await type('opening-amount-0', '500');
    await click('Add opening amount');
    await type('opening-currency-1', 'JPY');
    await type('opening-amount-1', '1200');
    const boxes =
      await TestbedHarnessEnvironment.loader(fixture).getAllHarnesses(MatCheckboxHarness);
    await boxes[1]?.check();
    await submit();
    const req = http.expectOne('/api/storages');
    expect(req.request.body).toEqual({
      name: 'ZZ-Vault',
      kind: 'vault',
      openings: [
        { currency: 'USD', amountMinor: 50000 },
        { currency: 'JPY', amountMinor: -1200 },
      ],
    });
    const saved = aStorage({ name: 'ZZ-Vault', kind: 'vault' });
    req.flush(saved, { status: 201, statusText: 'Created' });
    await vi.waitFor(() => expect(created).toEqual([saved]));
    await tick();
    expect(byId('account-name').value).toBe('');
  });

  it('asks for a name, sends nothing and moves focus to the name', async () => {
    await create();
    await type('account-name', '   ');
    await submit();
    expect(text()).toContain('Enter a name.');
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('account-name'));
    http.expectNone('/api/storages');
  });

  it('refuses one currency twice', async () => {
    await create();
    await type('account-name', 'ZZ-Bank');
    await click('Add opening amount');
    await type('opening-currency-0', 'UAH');
    await type('opening-amount-0', '1');
    await click('Add opening amount');
    await type('opening-currency-1', 'UAH');
    await type('opening-amount-1', '2');
    await submit();
    expect(text()).toContain('This currency is listed twice.');
    http.expectNone('/api/storages');
  });

  it('checks an amount against the exponent of its own currency', async () => {
    await create();
    await type('account-name', 'ZZ-Bank');
    await click('Add opening amount');
    await type('opening-currency-0', 'JPY');
    await type('opening-amount-0', '1.5');
    await submit();
    expect(text()).toContain('This currency has no decimals - enter a whole number.');
    http.expectNone('/api/storages');
  });

  it('stops adding lines at ten and removes a line', async () => {
    await create();
    for (let i = 0; i < 10; i++) await click('Add opening amount');
    const add = [...host.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Add opening amount',
    )!;
    expect(add.getAttribute('aria-disabled')).toBe('true');
    add.click();
    await tick();
    expect(host.querySelectorAll('.opening')).toHaveLength(10);
    await click('Remove');
    expect(add.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps the keyboard on Add opening after the tenth line and after a removed one', async () => {
    await create();
    const add = [...host.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === 'Add opening amount',
    )!;
    add.focus();
    for (let i = 0; i < 10; i++) await click('Add opening amount');
    expect(add.disabled).toBe(false);

    const remove = [...host.querySelectorAll('button')].filter(
      (b) => b.textContent.trim() === 'Remove',
    );
    remove.at(-1)!.focus();
    remove.at(-1)!.click();
    await tick();
    await vi.waitFor(() => expect(document.activeElement).toBe(add));
  });

  it('shows a taken name in Ukrainian, never the server text', async () => {
    TestBed.inject(I18n).setLang('uk');
    await create();
    await type('account-name', 'ZZ-Bank');
    await submit();
    http
      .expectOne('/api/storages')
      .flush(
        { error: { code: 'conflict', reason: 'storage_name_taken', message: 'server words' } },
        { status: 409, statusText: 'Conflict' },
      );
    await vi.waitFor(async () => {
      await tick();
      expect(alertText()).toContain('Рахунок з такою назвою вже є.');
    });
    expect(alertText()).not.toContain('server words');
    expectNoEnglish(host, ['UAH', 'USD', 'EUR', 'JPY']);
  });

  it('gives the reason when the account limit refuses the new one', async () => {
    await create();
    await type('account-name', 'ZZ-Bank');
    await submit();
    http.expectOne('/api/storages').flush(
      {
        error: {
          code: 'validation_failed',
          reason: 'storages_full',
          params: { max: 100 },
          message: 'server words',
        },
      },
      { status: 400, statusText: 'Bad Request' },
    );

    await vi.waitFor(async () => {
      await tick();
      expect(alertText()).toContain('You can keep at most 100 accounts.');
    });
  });

  it('keeps the connection-lost alert and asks for a reload', async () => {
    await create();
    let reloads = 0;
    fixture.componentInstance.reloadRequested.subscribe(() => reloads++);
    await type('account-name', 'ZZ-Bank');
    await submit();
    http.expectOne('/api/storages').error(new ProgressEvent('error'));
    await vi.waitFor(async () => {
      await tick();
      expect(alertText()).toContain('Connection lost');
    });
    expect(reloads).toBe(1);
  });
});
