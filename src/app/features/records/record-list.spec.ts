import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MoneyRecord } from '../../core/api/api-types';
import { aRecord } from '../../../testing/api-fixtures';
import { RecordList } from './record-list';

describe('RecordList', () => {
  let fixture: ComponentFixture<RecordList>;
  let emitted: number[];

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const button = (name: RegExp): HTMLButtonElement => {
    const found = Array.from(root().querySelectorAll('button')).find((candidate) =>
      name.test(candidate.getAttribute('aria-label') ?? candidate.textContent),
    );
    if (!found) throw new Error(`no button matching ${name}`);
    return found;
  };

  async function render(records: MoneyRecord[], exponents = new Map([['USD', 2]])): Promise<void> {
    fixture.componentRef.setInput('records', records);
    fixture.componentRef.setInput('exponents', exponents);
    await fixture.whenStable();
  }

  beforeEach(() => {
    fixture = TestBed.createComponent(RecordList);
    emitted = [];
    fixture.componentInstance.deleteConfirmed.subscribe((id) => emitted.push(id));
  });

  it('shows the period when occurredOn is null', async () => {
    await render([
      aRecord({ occurredOn: null, periodStart: '2026-11-01', periodEnd: '2026-11-30' }),
    ]);
    expect(root().textContent).toContain('1 Nov 2026 - 30 Nov 2026');
  });

  it('shows the stored date, the formatted amount and a muted no-label note', async () => {
    await render([aRecord({ amountMinor: -5 })]);
    expect(root().textContent).toContain('1 Dec 2026');
    expect(root().textContent).toContain('-0.05');
    expect(root().querySelector('.muted')?.textContent).toContain('No label');
  });

  it('shows the raw minor integer and the code for an unknown currency', async () => {
    await render([aRecord({ amountMinor: 1250, currency: 'XYZ' })]);
    expect(root().textContent).toContain('1250 XYZ');
  });

  it('groups the digits of a large amount', async () => {
    await render([aRecord({ amountMinor: 4500000 })]);
    expect(root().querySelector('.amount')?.textContent.trim()).toBe('45\u00a0000.00 USD');
  });

  it('names a spend with a negative amount as money back', async () => {
    await render([aRecord({ direction: 'spend', amountMinor: -4000 })]);
    expect(root().querySelector('.direction')?.textContent.trim()).toBe('Spend (money back)');
  });

  it('labels the confirm button Yes, delete', async () => {
    await render([aRecord({ id: 7 })]);
    button(/^Delete/).click();
    await fixture.whenStable();
    expect(button(/^Yes, delete/).textContent.trim()).toBe('Yes, delete');
  });

  it('asks for confirmation on the first Delete click and emits nothing', async () => {
    await render([aRecord({ id: 7 })]);
    button(/^Delete/).click();
    await fixture.whenStable();
    expect(root().textContent).toContain('Delete this record?');
    expect(emitted).toEqual([]);
    expect(document.activeElement).toBe(button(/^Yes, delete/));
  });

  it('emits the id on confirm', async () => {
    await render([aRecord({ id: 7 })]);
    button(/^Delete/).click();
    await fixture.whenStable();
    button(/^Yes, delete/).click();
    expect(emitted).toEqual([7]);
  });

  it('restores the row on Cancel', async () => {
    await render([aRecord({ id: 7 })]);
    button(/^Delete/).click();
    await fixture.whenStable();
    button(/^Cancel/).click();
    await fixture.whenStable();
    expect(root().textContent).not.toContain('Delete this record?');
    expect(emitted).toEqual([]);
    expect(button(/^Delete/)).toBeTruthy();
  });

  it('returns focus to that row Delete button after Cancel', async () => {
    await render([aRecord({ id: 1 }), aRecord({ id: 2 })]);
    const secondRow = root().querySelectorAll('li')[1];
    secondRow?.querySelector('button')?.click();
    await fixture.whenStable();
    const cancel = Array.from(secondRow?.querySelectorAll('button') ?? []).find((candidate) =>
      /^Cancel/.test(candidate.getAttribute('aria-label') ?? ''),
    );
    if (!cancel) throw new Error('no Cancel button in the second row');
    cancel.click();
    await fixture.whenStable();
    const restored = secondRow?.querySelector('button');
    expect(restored?.getAttribute('aria-label')).toMatch(/^Delete/);
    expect(document.activeElement).toBe(restored);
  });

  it('marks the list as a list for assistive technology', async () => {
    await render([aRecord({ id: 1 })]);
    expect(root().querySelector('ul')?.getAttribute('role')).toBe('list');
  });

  it('confirms one row at a time', async () => {
    await render([aRecord({ id: 1 }), aRecord({ id: 2 })]);
    button(/^Delete/).click();
    await fixture.whenStable();
    Array.from(root().querySelectorAll('button'))
      .filter((candidate) => /^Delete/.test(candidate.getAttribute('aria-label') ?? ''))[1]
      ?.click();
    await fixture.whenStable();
    expect(root().querySelectorAll('.confirm').length).toBe(1);
  });

  it('disables the buttons of the row being deleted', async () => {
    await render([aRecord({ id: 1 }), aRecord({ id: 2 })]);
    fixture.componentRef.setInput('deletingId', 2);
    await fixture.whenStable();
    const rows = root().querySelectorAll('li');
    expect(rows[0]?.querySelector('button')?.disabled).toBe(false);
    expect(rows[1]?.querySelector('button')?.disabled).toBe(true);
  });

  describe('storages and moves', () => {
    const names = new Map([
      [2, 'Bank'],
      [3, 'Vault'],
    ]);

    async function renderWithNames(records: MoneyRecord[]): Promise<void> {
      fixture.componentRef.setInput('storageNames', names);
      await render(records);
    }

    it('shows the storage name of a record', async () => {
      await renderWithNames([aRecord({ storageId: 2 })]);
      expect(root().querySelector('.storage')?.textContent).toContain('Bank');
    });

    it('shows no storage text for a storage it does not know', async () => {
      await renderWithNames([aRecord({ storageId: 99 })]);
      expect(root().querySelector('.storage')).toBeNull();
      expect(root().querySelectorAll('li')).toHaveLength(1);
    });

    it('reads a move leg by its sign and confirms deleting both sides', async () => {
      await renderWithNames([
        aRecord({ id: 5, direction: 'transfer', amountMinor: -1000, storageId: 2, moveId: 1 }),
        aRecord({ id: 6, direction: 'transfer', amountMinor: 1000, storageId: 3, moveId: 1 }),
      ]);
      const rows = Array.from(root().querySelectorAll('li'));
      expect(rows[0]?.querySelector('.direction')?.textContent).toContain('Move out');
      expect(rows[1]?.querySelector('.direction')?.textContent).toContain('Move in');
      button(/^Delete Move out/).click();
      await fixture.whenStable();
      expect(root().textContent).toContain('Delete this move (both sides)?');
    });

    it('keeps the plain question for a record outside a move', async () => {
      await renderWithNames([aRecord({ id: 7 })]);
      button(/^Delete/).click();
      await fixture.whenStable();
      expect(root().textContent).toContain('Delete this record?');
    });
  });

  it('renders Delete, the confirm and Cancel as Material buttons, the confirm never filled', async () => {
    await render([aRecord({ id: 7 })]);
    const loader = TestbedHarnessEnvironment.loader(fixture);
    await (await loader.getHarness(MatButtonHarness.with({ text: 'Delete' }))).click();
    const confirm = await loader.getHarness(
      MatButtonHarness.with({ selector: '[aria-label^="Yes, delete"]' }),
    );
    expect(await confirm.getAppearance()).toBe('outlined');
    expect(document.activeElement).toBe(button(/^Yes, delete/));
    await (await loader.getHarness(MatButtonHarness.with({ text: 'Cancel' }))).click();
    await fixture.whenStable();
    expect(document.activeElement).toBe(button(/^Delete/));
  });
});
