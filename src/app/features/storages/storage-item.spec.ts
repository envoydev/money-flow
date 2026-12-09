import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { StorageItem, type StorageRow } from './storage-item';

const BANK: StorageRow = {
  id: 7,
  name: 'Bank',
  kind: 'Bank account',
  archived: false,
  balances: [
    { currency: 'UAH', text: '1,250.00 UAH' },
    { currency: 'USD', text: '-40.00 USD' },
  ],
};

describe('StorageItem', () => {
  let fixture: ComponentFixture<StorageItem>;
  let http: HttpTestingController;
  let changed: string[];
  let listChanged: string[];
  let reloads: number;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (): string => root().textContent;
  const button = (label: string): HTMLButtonElement => {
    const found = Array.from(root().querySelectorAll('button')).find(
      (b) => b.textContent.trim() === label,
    );
    if (!found) throw new Error(`no button '${label}' in: ${text()}`);
    return found;
  };
  const nameInput = (): HTMLInputElement => {
    const found = root().querySelector<HTMLInputElement>('input[type="text"]');
    if (!found) throw new Error('no name input');
    return found;
  };

  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function click(label: string): Promise<void> {
    button(label).click();
    await settle();
  }

  async function typeName(value: string): Promise<void> {
    nameInput().value = value;
    nameInput().dispatchEvent(new Event('input'));
    await settle();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(StorageItem);
    fixture.componentRef.setInput('storage', BANK);
    changed = [];
    listChanged = [];
    reloads = 0;
    fixture.componentInstance.changed.subscribe((notice) => changed.push(notice));
    fixture.componentInstance.listChanged.subscribe((notice) => listChanged.push(notice));
    fixture.componentInstance.reloadRequested.subscribe(() => reloads++);
    await settle();
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('shows the name, the kind and a balance per currency', () => {
    expect(root().querySelector('h3')?.textContent).toBe('Bank');
    expect(text()).toContain('Bank account');
    expect(text()).toContain('1,250.00 UAH');
    expect(text()).toContain('-40.00 USD');
  });

  it('reads a storage with no balances as having no money yet', async () => {
    fixture.componentRef.setInput('storage', { ...BANK, balances: [] });
    await settle();
    expect(text()).toContain('No money recorded yet');
  });

  it('opens the rename field with the current name and focus in it', async () => {
    await click('Rename');
    expect(nameInput().value).toBe('Bank');
    expect(document.activeElement).toBe(nameInput());
  });

  it('saves the new name and reports the change', async () => {
    await click('Rename');
    await typeName('Main bank');
    await click('Save');
    const req = http.expectOne('/api/storages/7');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ name: 'Main bank' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => expect(changed).toEqual(['Storage renamed.']));
    expect(listChanged).toEqual([]);
  });

  it('says Storage renamed. on the card and puts focus back on Rename', async () => {
    await click('Rename');
    await typeName('Main bank');
    await click('Save');
    http.expectOne('/api/storages/7').flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('[role="status"]')?.textContent.trim()).toBe('Storage renamed.');
      expect(document.activeElement).toBe(button('Rename'));
    });
  });

  it('drops the rename status once the next action starts', async () => {
    await click('Rename');
    await typeName('Main bank');
    await click('Save');
    http.expectOne('/api/storages/7').flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => expect(changed).toHaveLength(1));
    await settle();
    await click('Delete');
    expect(root().querySelector('[role="status"]')?.textContent.trim() ?? '').toBe('');
  });

  it('moves focus to the name after an empty rename', async () => {
    await click('Rename');
    await typeName('');
    button('Save').focus();
    await click('Save');
    await vi.waitFor(() => expect(document.activeElement).toBe(nameInput()));
    http.expectNone('/api/storages/7');
  });

  it('keeps focus on Archive after the connection drops, no longer marked busy', async () => {
    const archive = button('Archive');
    archive.focus();
    await click('Archive');
    expect(archive.disabled).toBe(false);
    expect(archive.getAttribute('aria-disabled')).toBe('true');
    http.expectOne('/api/storages/7').error(new ProgressEvent('error'));
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('[role="alert"]')?.textContent).toContain('Connection lost');
    });
    expect(document.activeElement).toBe(archive);
    expect(archive.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('clears its alert once the storage list reloads', async () => {
    fixture.componentRef.setInput('listVersion', { items: [] });
    await settle();
    await click('Archive');
    http.expectOne('/api/storages/7').error(new ProgressEvent('error'));
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('[role="alert"]')).not.toBeNull();
    });
    fixture.componentRef.setInput('listVersion', { items: [] });
    await settle();
    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('asks for a name and sends nothing when the name is blank', async () => {
    await click('Rename');
    await typeName('   ');
    await click('Save');
    http.expectNone('/api/storages/7');
    expect(text()).toContain('Enter a name.');
  });

  it('shows the clash and keeps the field open when the name is taken', async () => {
    await click('Rename');
    await typeName('Wallet');
    await click('Save');
    http
      .expectOne('/api/storages/7')
      .flush(
        { error: { code: 'conflict', message: 'A storage with this name already exists.' } },
        { status: 409, statusText: 'Conflict' },
      );
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('[role="alert"]')?.textContent).toContain(
        'A storage with this name already exists.',
      );
    });
    expect(nameInput().value).toBe('Wallet');
    expect(changed).toEqual([]);
  });

  it('closes the rename field on Cancel and sends nothing', async () => {
    await click('Rename');
    await typeName('Other');
    await click('Cancel');
    expect(root().querySelector('input[type="text"]')).toBeNull();
    expect(root().querySelector('h3')?.textContent).toBe('Bank');
    http.expectNone('/api/storages/7');
  });

  it('archives a storage and reports the change', async () => {
    await click('Archive');
    const req = http.expectOne('/api/storages/7');
    expect(req.request.body).toEqual({ archived: true });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => expect(listChanged).toEqual(['Storage archived.']));
    expect(changed).toEqual([]);
  });

  it('offers Restore instead of Archive for an archived storage', async () => {
    fixture.componentRef.setInput('storage', { ...BANK, archived: true });
    await settle();
    expect(() => button('Archive')).toThrow();
    await click('Restore');
    const req = http.expectOne('/api/storages/7');
    expect(req.request.body).toEqual({ archived: false });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => expect(listChanged).toEqual(['Storage restored.']));
  });

  it('asks before it deletes, then deletes and reports the change', async () => {
    await click('Delete');
    expect(text()).toContain('Delete Bank?');
    http.expectNone('/api/storages/7');
    await click('Yes, delete');
    const req = http.expectOne('/api/storages/7');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => expect(listChanged).toEqual(['Storage deleted.']));
  });

  it('keeps the storage on Cancel', async () => {
    await click('Delete');
    await click('Cancel');
    expect(text()).not.toContain('Delete Bank?');
    http.expectNone('/api/storages/7');
  });

  it('shows why a delete was refused and offers Archive again instead of a retry', async () => {
    await click('Delete');
    await click('Yes, delete');
    http.expectOne('/api/storages/7').flush(
      {
        error: {
          code: 'conflict',
          message: 'Records still use this storage. Delete them first.',
        },
      },
      { status: 409, statusText: 'Conflict' },
    );
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('[role="alert"]')?.textContent.trim()).toBe(
        'Error: Records still use this storage. Archive it to hide it and keep its history.',
      );
    });
    expect(listChanged).toEqual([]);
    expect(() => button('Yes, delete')).toThrow();
    expect(button('Archive')).toBeTruthy();
  });

  it('asks for a reload when the connection drops during a delete', async () => {
    await click('Delete');
    await click('Yes, delete');
    http.expectOne('/api/storages/7').error(new ProgressEvent('error'));
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('[role="alert"]')?.textContent).toContain('Connection lost');
    });
    expect(reloads).toBe(1);
  });

  describe('as a Material card', () => {
    const loader = () => TestbedHarnessEnvironment.loader(fixture);

    it('wraps the storage in a card', async () => {
      expect(root().querySelector('article.card')?.textContent).toContain('Bank');
    });

    it('returns focus to Rename after Cancel, and makes Save the filled button', async () => {
      await click('Rename');
      expect(document.activeElement).toBe(nameInput());
      const field = await loader().getHarness(MatFormFieldHarness);
      expect(await field.getAppearance()).toBe('outline');
      const save = await loader().getHarness(MatButtonHarness.with({ text: 'Save' }));
      expect(await save.getAppearance()).toBe('filled');
      await click('Cancel');
      expect(document.activeElement).toBe(button('Rename'));
    });

    it('marks an empty name invalid', async () => {
      await click('Rename');
      await typeName('');
      await click('Save');
      expect(nameInput().getAttribute('aria-invalid')).toBe('true');
    });

    it('focuses the filled danger Yes, delete on Delete, and Delete again after a refused delete', async () => {
      await click('Delete');
      expect(document.activeElement).toBe(button('Yes, delete'));
      const confirm = await loader().getHarness(MatButtonHarness.with({ text: 'Yes, delete' }));
      expect(await confirm.getAppearance()).toBe('filled');
      expect(button('Yes, delete').classList).toContain('danger');
      await click('Yes, delete');
      http.expectOne('/api/storages/7').flush(
        {
          error: {
            code: 'conflict',
            message: 'Records still use this storage. Delete them first.',
          },
        },
        { status: 409, statusText: 'Conflict' },
      );
      await vi.waitFor(async () => {
        await settle();
        expect(document.activeElement).toBe(button('Delete'));
      });
    });
  });

  it('speaks only Ukrainian in uk mode, a refused delete included', async () => {
    TestBed.inject(I18n).setLang('uk');
    fixture.componentRef.setInput('storage', { ...BANK, kind: 'Банківський рахунок' });
    await settle();
    expectNoEnglish(root(), ['Bank']);

    await click('Видалити');
    await click('Так, видалити');
    http
      .expectOne('/api/storages/7')
      .flush(
        { error: { code: 'conflict', reason: 'storage_in_use', message: 'server words' } },
        { status: 409, statusText: 'Conflict' },
      );
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('[role="alert"]')?.textContent).toContain(
        'Це сховище ще використовують записи. Сховайте його в архів, щоб зберегти історію.',
      );
    });
    expectNoEnglish(root(), ['Bank']);
  });
});
