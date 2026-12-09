import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { By } from '@angular/platform-browser';
import { problemText } from '../../core/api/api-error';
import type { Storage } from '../../core/api/api-types';
import { CURRENCIES, aRecord, aStorage } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { MoveForm } from './move-form';
import { StorageForm } from './storage-form';
import { StorageItem } from './storage-item';
import { StoragesPage } from './storages-page';

const STORAGES: Storage[] = [
  aStorage({
    id: 1,
    name: 'Bank',
    kind: 'bank_account',
    balances: [
      { currency: 'UAH', amountMinor: 125000 },
      { currency: 'USD', amountMinor: -4000 },
    ],
  }),
  aStorage({
    id: 2,
    name: 'Home vault',
    kind: 'vault',
    balances: [{ currency: 'JPY', amountMinor: 5000 }],
  }),
  aStorage({ id: 3, name: 'Wallet', kind: 'wallet', balances: [] }),
];

describe('StoragesPage', () => {
  let fixture: ComponentFixture<StoragesPage>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (): string => root().textContent;

  async function settle(): Promise<void> {
    await fixture.whenStable();
    TestBed.tick();
    fixture.detectChanges();
  }

  async function load(storages: Storage[] = STORAGES): Promise<void> {
    fixture = TestBed.createComponent(StoragesPage);
    fixture.detectChanges();
    http.expectOne('/api/currencies').flush({ items: CURRENCIES });
    http.expectOne('/api/storages').flush({ items: storages });
    await settle();
  }

  async function expectReload(): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      http.expectOne('/api/storages').flush({ items: STORAGES });
    });
    await settle();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('lists each storage with its kind and a balance per currency', async () => {
    await load();
    const items = Array.from(root().querySelectorAll('.storage-list > li'));
    expect(items).toHaveLength(3);
    expect(items[0]?.textContent).toContain('Bank');
    expect(items[0]?.textContent).toContain('Bank account');
    expect(items[0]?.textContent).toContain('1\u00a0250.00 UAH');
    expect(items[0]?.textContent).toContain('-40.00 USD');
    expect(items[1]?.textContent).toContain('5\u00a0000 JPY');
  });

  it('reads a storage with no money as having none yet', async () => {
    await load();
    expect(root().querySelectorAll('.storage-list > li')[2]?.textContent).toContain(
      'No money recorded yet',
    );
  });

  it('says there are no storages yet', async () => {
    await load([]);
    expect(text()).toContain('No storages yet - add one below.');
  });

  it('reloads the storages after a storage is created', async () => {
    await load();
    fixture.debugElement
      .query(By.directive(StorageForm))
      .componentInstance.created.emit(aStorage({ id: 4, name: 'Savings' }));
    await expectReload();
    expect(root().querySelector('.notice')?.textContent.trim()).toBe('');
  });

  it('reloads the storages after a move is saved', async () => {
    await load();
    fixture.debugElement
      .query(By.directive(MoveForm))
      .componentInstance.moved.emit({ id: 1, records: [aRecord(), aRecord()] });
    const before = document.activeElement;
    await expectReload();
    expect(root().querySelector('.notice')?.textContent.trim()).toBe('');
    expect(document.activeElement).toBe(before);
  });

  it('groups the digits of a balance', async () => {
    await load([
      aStorage({ id: 1, name: 'Bank', balances: [{ currency: 'USD', amountMinor: 122451575 }] }),
    ]);
    expect(root().querySelector('.storage-list > li')?.textContent).toContain(
      '1\u00a0224\u00a0515.75 USD',
    );
  });

  it('says what happened and moves focus to the balances heading when a card leaves the list', async () => {
    await load();
    const items = fixture.debugElement.queryAll(By.directive(StorageItem));
    items[0]?.componentInstance.listChanged.emit('Storage archived.');
    await expectReload();
    expect(root().querySelector('.notice')?.textContent.trim()).toBe('Storage archived.');
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(root().querySelector('#balances-heading')),
    );
  });

  it('gives the cards a new list version after each successful load', async () => {
    await load();
    const card = () =>
      fixture.debugElement.queryAll(By.directive(StorageItem))[0]?.componentInstance as StorageItem;
    const loaded = card().listVersion();
    expect(loaded).toEqual({ items: STORAGES });
    fixture.debugElement.query(By.directive(MoveForm)).componentInstance.reloadRequested.emit();
    await expectReload();
    expect(card().listVersion()).toEqual({ items: STORAGES });
    expect(card().listVersion()).not.toBe(loaded);
  });

  it('keeps the cards and both forms on screen, with Try again, when a reload fails', async () => {
    await load();
    const moveForm = fixture.debugElement.query(By.directive(MoveForm)).componentInstance;
    moveForm.reloadRequested.emit();
    await vi.waitFor(() => {
      TestBed.tick();
      http.expectOne('/api/storages').error(new ProgressEvent('error'), { status: 0 });
    });
    await settle();
    expect(root().querySelectorAll('.storage-list > li')).toHaveLength(3);
    expect(fixture.debugElement.query(By.directive(MoveForm))?.componentInstance).toBe(moveForm);
    expect(fixture.debugElement.query(By.directive(StorageForm))).not.toBeNull();
    expect(root().querySelector('.balances [role="alert"]')?.textContent.trim()).toBe(
      'Error: Could not refresh - these balances may be out of date.',
    );
    expect(
      Array.from(root().querySelectorAll('button')).some(
        (b) => b.textContent.trim() === 'Try again',
      ),
    ).toBe(true);
  });

  it('tells the add-storage form which currencies the household holds, most-held first', async () => {
    await load([
      aStorage({ id: 1, balances: [{ currency: 'USD', amountMinor: 1 }] }),
      aStorage({
        id: 2,
        name: 'Vault',
        balances: [
          { currency: 'UAH', amountMinor: 1 },
          { currency: 'USD', amountMinor: 1 },
        ],
      }),
    ]);
    const form = fixture.debugElement.query(By.directive(StorageForm))
      .componentInstance as StorageForm;
    expect(form.usedCurrencies()).toEqual(['USD', 'UAH']);
  });

  it('lists archived storages apart and leaves them out of the move form', async () => {
    await load([...STORAGES, aStorage({ id: 9, name: 'Closed bank', archived: true })]);
    const archived = root().querySelector('[aria-labelledby="archived-heading"]');
    expect(archived?.textContent).toContain('Closed bank');
    expect(root().querySelector('.balances')?.textContent).not.toContain('Closed bank');
    const moveForm = fixture.debugElement.query(By.directive(MoveForm))
      .componentInstance as MoveForm;
    expect(moveForm.storages().map((s) => s.name)).toEqual(['Bank', 'Home vault', 'Wallet']);
  });

  it('reloads the storages after a storage is renamed or deleted', async () => {
    await load();
    const items = fixture.debugElement.queryAll(By.directive(StorageItem));
    expect(items.map((item) => item.componentInstance.storage().name)).toEqual([
      'Bank',
      'Home vault',
      'Wallet',
    ]);
    items[0]?.componentInstance.changed.emit('Storage renamed.');
    await expectReload();
    expect(root().querySelector('.notice')?.textContent.trim()).toBe('');
  });

  it('shows the problem with a way to try again when the list fails', async () => {
    fixture = TestBed.createComponent(StoragesPage);
    fixture.detectChanges();
    http.expectOne('/api/currencies').flush({ items: CURRENCIES });
    http
      .expectOne('/api/storages')
      .flush(
        { error: { code: 'internal', message: 'x' } },
        { status: 500, statusText: 'Server Error' },
      );
    await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain(problemText('internal'));
    const retry = Array.from(root().querySelectorAll('button')).find((b) =>
      b.textContent.includes('Try again'),
    );
    retry?.click();
    await expectReload();
    expect(root().querySelectorAll('.storage-list > li')).toHaveLength(3);
  });

  it('offers Try again as a Material button that loads the storages again', async () => {
    fixture = TestBed.createComponent(StoragesPage);
    fixture.detectChanges();
    http.expectOne('/api/currencies').flush({ items: CURRENCIES });
    http
      .expectOne('/api/storages')
      .flush(
        { error: { code: 'internal', message: 'x' } },
        { status: 500, statusText: 'Server Error' },
      );
    await settle();
    const loader = TestbedHarnessEnvironment.loader(fixture);
    const retry = await loader.getHarness(MatButtonHarness.with({ text: 'Try again' }));
    expect(await retry.getAppearance()).toBe('outlined');
    (await retry.host()).dispatchEvent('click');
    await expectReload();
    expect(
      root().querySelectorAll('.storage-list > li > app-storage-item article.card'),
    ).toHaveLength(3);
  });

  it('speaks only Ukrainian in uk mode, the kinds included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await load();

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Сховища');
    expect(root().querySelector('.storage-list > li')?.textContent).toContain(
      'Банківський рахунок',
    );
    expectNoEnglish(root(), ['Home vault', 'Bank', 'Wallet', 'JPY']);
  });
});
