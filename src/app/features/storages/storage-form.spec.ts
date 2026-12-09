import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatCheckboxHarness } from '@angular/material/checkbox/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { aStorage, CURRENCIES } from '../../../testing/api-fixtures';
import { Storage } from '../../core/api/api-types';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { StorageForm } from './storage-form';

describe('StorageForm', () => {
  let fixture: ComponentFixture<StorageForm>;
  let httpMock: HttpTestingController;
  let host: HTMLElement;
  let created: Storage[];

  async function create() {
    fixture = TestBed.createComponent(StorageForm);
    fixture.componentRef.setInput('currencies', CURRENCIES);
    created = [];
    fixture.componentInstance.created.subscribe((s) => created.push(s));
    host = fixture.nativeElement;
    document.body.appendChild(host);
    await tick();
  }

  async function tick() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function byId<T extends HTMLElement>(id: string): T {
    const found = host.querySelector<T>(`#${id}`);
    if (!found) throw new Error(`no element #${id}`);
    return found;
  }

  async function type(id: string, value: string) {
    const element = byId<HTMLInputElement | HTMLSelectElement>(id);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await tick();
  }

  async function checkDebt(line: number) {
    const loader = TestbedHarnessEnvironment.loader(fixture);
    const boxes = await loader.getAllHarnesses(
      MatCheckboxHarness.with({ label: 'Debt or overdraft' }),
    );
    await boxes[line]?.check();
    await tick();
  }

  function button(text: string): HTMLButtonElement {
    const found = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent.trim() === text,
    );
    if (!found) throw new Error(`no button ${text}`);
    return found;
  }

  async function click(text: string) {
    button(text).click();
    await tick();
  }

  async function submit() {
    const form = host.querySelector('form');
    if (!form) throw new Error('no form');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  const text = () => host.textContent;

  let scrolled: Element[];

  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    host.remove();
    httpMock.verify();
    localStorage.clear();
  });

  const submitButton = () => button('Add storage');
  const alertText = () => host.querySelector('[role="alert"]')?.textContent.trim();
  const statusText = () => host.querySelector('[role="status"]')?.textContent.trim();

  async function duplicateName() {
    await type('storage-name', 'Bank');
    await submit();
    httpMock
      .expectOne('/api/storages')
      .flush(
        { error: { code: 'conflict', message: 'A storage with this name already exists.' } },
        { status: 409, statusText: 'Conflict' },
      );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(alertText()).toBe('Error: A storage with this name already exists.');
    });
  }

  it('moves focus to the name after an empty submit', async () => {
    await create();
    submitButton().focus();
    await submit();
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('storage-name'));
    httpMock.expectNone('/api/storages');
  });

  it('keeps Add storage focusable but marked busy while the create is pending', async () => {
    await create();
    await type('storage-name', 'Bank');
    submitButton().focus();
    await submit();
    expect(submitButton().disabled).toBe(false);
    expect(submitButton().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(submitButton());
    httpMock.expectOne('/api/storages').flush(aStorage(), { status: 201, statusText: 'Created' });
    await vi.waitFor(() => expect(created).toHaveLength(1));
  });

  it('clears the duplicate-name alert once the storage list reloads', async () => {
    await create();
    fixture.componentRef.setInput('listVersion', []);
    await tick();
    await duplicateName();
    fixture.componentRef.setInput('listVersion', []);
    await tick();
    expect(alertText()).toBeUndefined();
  });

  it('clears the duplicate-name alert once the name changes', async () => {
    await create();
    await duplicateName();
    await type('storage-name', 'Bank 2');
    expect(alertText()).toBeUndefined();
  });

  it('opens a new line in a currency the household already holds', async () => {
    await create();
    fixture.componentRef.setInput('usedCurrencies', ['UAH', 'USD']);
    await tick();
    await click('Add opening amount');
    expect(byId<HTMLSelectElement>('opening-currency-0').value).toBe('UAH');
    await click('Add opening amount');
    expect(byId<HTMLSelectElement>('opening-currency-1').value).toBe('USD');
  });

  it('says Storage added. under its own button and drops it once the name changes', async () => {
    await create();
    await type('storage-name', 'Bank');
    await submit();
    httpMock.expectOne('/api/storages').flush(aStorage(), { status: 201, statusText: 'Created' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(statusText()).toBe('Storage added.');
    });
    await type('storage-name', 'Wallet');
    expect(statusText() ?? '').toBe('');
  });

  it('scrolls Storage added. into view, so a phone shows it under the button', async () => {
    await create();
    await type('storage-name', 'Bank');
    await submit();
    httpMock.expectOne('/api/storages').flush(aStorage(), { status: 201, statusText: 'Created' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(scrolled).toEqual([host.querySelector('[role="status"]')]);
    });
  });

  it('keeps Connection lost after the storage list reloads', async () => {
    await create();
    fixture.componentRef.setInput('listVersion', []);
    await tick();
    await type('storage-name', 'Bank');
    await submit();
    httpMock.expectOne('/api/storages').error(new ProgressEvent('error'), { status: 0 });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(alertText()).toContain('Connection lost');
    });
    fixture.componentRef.setInput('listVersion', []);
    await tick();
    expect(alertText()).toContain('Connection lost');
  });

  it('sends the name, the kind and each opening in minor units', async () => {
    await create();
    await type('storage-name', 'Home vault');
    await type('storage-kind', 'vault');
    await click('Add opening amount');
    await type('opening-currency-0', 'USD');
    await type('opening-amount-0', '500');
    await click('Add opening amount');
    await type('opening-currency-1', 'JPY');
    await type('opening-amount-1', '1200');
    await checkDebt(1);
    await submit();
    const req = httpMock.expectOne('/api/storages');
    expect(req.request.body).toEqual({
      name: 'Home vault',
      kind: 'vault',
      openings: [
        { currency: 'USD', amountMinor: 50000 },
        { currency: 'JPY', amountMinor: -1200 },
      ],
    });
    const saved = aStorage({ name: 'Home vault', kind: 'vault' });
    req.flush(saved, { status: 201, statusText: 'Created' });
    await vi.waitFor(() => expect(created).toEqual([saved]));
    await tick();
    expect(byId<HTMLInputElement>('storage-name').value).toBe('');
    expect(host.querySelector('#opening-currency-0')).toBeNull();
  });

  it('lists the six kinds with plain labels', async () => {
    await create();
    const labels = Array.from(byId<HTMLSelectElement>('storage-kind').options).map((o) =>
      o.textContent.trim(),
    );
    expect(labels).toEqual(['Wallet', 'Bank account', 'Vault', 'Home savings', 'Savings', 'Other']);
  });

  it('asks for a name and sends nothing', async () => {
    await create();
    await type('storage-name', '   ');
    await submit();
    expect(text()).toContain('Enter a name.');
    httpMock.expectNone('/api/storages');
  });

  it('refuses one currency twice and sends nothing', async () => {
    await create();
    await type('storage-name', 'Bank');
    await click('Add opening amount');
    await type('opening-currency-0', 'UAH');
    await type('opening-amount-0', '1');
    await click('Add opening amount');
    await type('opening-currency-1', 'UAH');
    await type('opening-amount-1', '2');
    await submit();
    expect(text()).toContain('This currency is listed twice.');
    httpMock.expectNone('/api/storages');
  });

  it('checks each amount against its own currency', async () => {
    await create();
    await type('storage-name', 'Bank');
    await click('Add opening amount');
    await type('opening-currency-0', 'JPY');
    await type('opening-amount-0', '1.5');
    await submit();
    expect(text()).toContain('This currency has no decimals - enter a whole number.');
    httpMock.expectNone('/api/storages');
  });

  it('removes an opening line', async () => {
    await create();
    await click('Add opening amount');
    await click('Remove');
    expect(host.querySelector('#opening-currency-0')).toBeNull();
  });

  it('stops adding lines at ten', async () => {
    await create();
    for (let i = 0; i < 10; i++) await click('Add opening amount');
    expect(button('Add opening amount').disabled).toBe(true);
  });

  it('shows the server text for a duplicate name', async () => {
    await create();
    await type('storage-name', 'Bank');
    await submit();
    httpMock
      .expectOne('/api/storages')
      .flush(
        { error: { code: 'conflict', message: 'A storage with this name already exists.' } },
        { status: 409, statusText: 'Conflict' },
      );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        'A storage with this name already exists.',
      );
    });
    expect(byId<HTMLInputElement>('storage-name').value).toBe('Bank');
  });

  it('puts the fields in Material form fields and keeps Add storage the one filled button', async () => {
    await create();
    await click('Add opening amount');
    const loader = TestbedHarnessEnvironment.loader(fixture);
    const fields = await loader.getAllHarnesses(MatFormFieldHarness);
    const labels = await Promise.all(fields.map((field) => field.getLabel()));
    const looks = new Set(await Promise.all(fields.map((field) => field.getAppearance())));
    expect(looks).toEqual(new Set(['outline']));
    expect(labels).toEqual(['Name', 'Kind', 'Currency', 'Amount']);
    expect(await loader.getAllHarnesses(MatCheckboxHarness)).toHaveLength(1);
    const filled = await loader.getAllHarnesses(MatButtonHarness.with({ appearance: 'filled' }));
    expect(await Promise.all(filled.map((button) => button.getText()))).toEqual(['Add storage']);
  });

  it('speaks only Ukrainian in uk mode, its field errors included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await create();
    await click('Додати початкову суму');
    await submit();

    expect(text()).toContain('Введіть назву.');
    expectNoEnglish(host, ['JPY']);
  });

  it('shows a taken name in Ukrainian, never the server text', async () => {
    TestBed.inject(I18n).setLang('uk');
    await create();
    await type('storage-name', 'Bank');
    await submit();
    httpMock
      .expectOne('/api/storages')
      .flush(
        { error: { code: 'conflict', reason: 'storage_name_taken', message: 'server words' } },
        { status: 409, statusText: 'Conflict' },
      );

    await vi.waitFor(async () => {
      await tick();
      expect(alertText()).toContain('Сховище з такою назвою вже є.');
    });
    expect(alertText()).not.toContain('server words');
  });
});
