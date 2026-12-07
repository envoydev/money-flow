import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { aRecord, aStorage, CURRENCIES } from '../../../testing/api-fixtures';
import { Move, Storage } from '../../core/api/api-types';
import { MoveForm } from './move-form';

const BANK = aStorage({ id: 1, name: 'Bank', kind: 'bank_account' });
const VAULT = aStorage({ id: 2, name: 'Vault', kind: 'vault' });

describe('MoveForm', () => {
  let fixture: ComponentFixture<MoveForm>;
  let httpMock: HttpTestingController;
  let host: HTMLElement;
  let moved: Move[];
  let reloads: number;

  async function create(storages: Storage[] = [BANK, VAULT]) {
    fixture = TestBed.createComponent(MoveForm);
    fixture.componentRef.setInput('storages', storages);
    fixture.componentRef.setInput('currencies', CURRENCIES);
    moved = [];
    reloads = 0;
    fixture.componentInstance.moved.subscribe((m) => moved.push(m));
    fixture.componentInstance.reloadRequested.subscribe(() => reloads++);
    host = fixture.nativeElement;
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

  async function submit() {
    const form = host.querySelector('form');
    if (!form) throw new Error('no form');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 14, 9, 0));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    vi.useRealTimers();
  });

  it('sends an exchange from the bank to the vault in minor units', async () => {
    await create();
    await type('move-from-storage', '1');
    await type('move-from-currency', 'UAH');
    await type('move-from-amount', '10000.00');
    await type('move-to-storage', '2');
    await type('move-to-currency', 'USD');
    await type('move-to-amount', '240.00');
    await submit();
    const req = httpMock.expectOne('/api/moves');
    expect(req.request.body).toEqual({
      occurredOn: '2026-03-14',
      from: { storageId: 1, amountMinor: 1000000, currency: 'UAH' },
      to: { storageId: 2, amountMinor: 24000, currency: 'USD' },
    });
    const move = { id: 9, records: [aRecord({ id: 1 }), aRecord({ id: 2 })] };
    req.flush(move, { status: 201, statusText: 'Created' });
    await vi.waitFor(() => expect(moved).toEqual([move]));
    await tick();
    expect(byId<HTMLInputElement>('move-from-amount').value).toBe('');
  });

  it('moves the same amount when one currency is used and no arrival amount is typed', async () => {
    await create();
    await type('move-from-storage', '1');
    await type('move-from-currency', 'UAH');
    await type('move-from-amount', '50');
    await type('move-to-storage', '2');
    await type('move-to-currency', 'UAH');
    await submit();
    const req = httpMock.expectOne('/api/moves');
    expect(req.request.body).toMatchObject({
      from: { amountMinor: 5000 },
      to: { amountMinor: 5000 },
    });
    req.flush({ id: 1, records: [aRecord(), aRecord()] }, { status: 201, statusText: 'Created' });
  });

  it('asks for the arrival amount when the currencies differ', async () => {
    await create();
    await type('move-from-currency', 'UAH');
    await type('move-from-amount', '50');
    await type('move-to-currency', 'USD');
    await submit();
    expect(host.textContent).toContain('Enter the amount that arrives.');
    httpMock.expectNone('/api/moves');
  });

  it('refuses the same storage with the same currency and sends nothing', async () => {
    await create();
    await type('move-from-storage', '1');
    await type('move-from-currency', 'UAH');
    await type('move-from-amount', '50');
    await type('move-to-storage', '1');
    await type('move-to-currency', 'UAH');
    await submit();
    expect(host.textContent).toContain('Pick another storage or another currency.');
    httpMock.expectNone('/api/moves');
  });

  it('checks each amount against its own currency', async () => {
    await create();
    await type('move-from-currency', 'UAH');
    await type('move-from-amount', '100');
    await type('move-to-currency', 'JPY');
    await type('move-to-amount', '1.5');
    await submit();
    expect(host.textContent).toContain('This currency has no decimals - enter a whole number.');
    httpMock.expectNone('/api/moves');
  });

  it('says to add a storage first when there are none', async () => {
    await create([]);
    expect(host.textContent).toContain('Add a storage first.');
    expect(host.querySelector('form')).toBeNull();
  });

  it('keeps the input and asks for a reload on a network error', async () => {
    await create();
    await type('move-from-amount', '50');
    await type('move-to-storage', '2');
    await submit();
    httpMock.expectOne('/api/moves').error(new ProgressEvent('error'), { status: 0 });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('[role="alert"]')).not.toBeNull();
    });
    expect(reloads).toBe(1);
    expect(byId<HTMLInputElement>('move-from-amount').value).toBe('50');
  });

  it('puts the seven fields in Material form fields and Move money as the one filled button', async () => {
    await create();
    const loader = TestbedHarnessEnvironment.loader(fixture);
    const fields = await loader.getAllHarnesses(MatFormFieldHarness);
    const labels = await Promise.all(fields.map((field) => field.getLabel()));
    const looks = new Set(await Promise.all(fields.map((field) => field.getAppearance())));
    expect(looks).toEqual(new Set(['outline']));
    expect(labels).toEqual([
      'Date',
      'Storage',
      'Currency',
      'Amount that leaves',
      'Storage',
      'Currency',
      'Amount that arrives',
    ]);
    const filled = await loader.getAllHarnesses(MatButtonHarness.with({ appearance: 'filled' }));
    expect(await Promise.all(filled.map((button) => button.getText()))).toEqual(['Move money']);
  });
});
