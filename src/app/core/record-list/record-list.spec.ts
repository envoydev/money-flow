import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MoneyRecord } from '../api/api-types';
import { aRecord } from '../../../testing/api-fixtures';
import { RecordList } from './record-list';

describe('RecordList', () => {
  let fixture: ComponentFixture<RecordList>;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;

  async function render(records: MoneyRecord[]): Promise<void> {
    fixture.componentRef.setInput('records', records);
    fixture.componentRef.setInput('exponents', new Map([['USD', 2]]));
    fixture.componentRef.setInput('storageNames', new Map([[3, 'ZZ-bank']]));
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    fixture = TestBed.createComponent(RecordList);
  });

  it('shows each label as one chip', async () => {
    await render([aRecord({ labels: ['ZZ-food'] })]);

    const chips = root().querySelectorAll('.chip');
    expect(chips).toHaveLength(1);
    expect(chips[0]?.textContent.trim()).toBe('ZZ-food');
  });

  it('marks a planned record as not paid', async () => {
    await render([aRecord({ direction: 'planned' })]);

    expect(root().textContent).toContain('not paid');
  });

  it('says no day when the record has none', async () => {
    await render([aRecord({ occurredOn: null })]);

    expect(root().querySelector('.when')?.textContent.trim()).toBe('no day');
  });

  it('links the row to its record page', async () => {
    await render([aRecord({ id: 7 })]);

    expect(root().querySelector('a')?.getAttribute('href')).toBe('/records/7');
  });

  it('reads 1250 minor units with exponent 2 as 12.50, and names the storage', async () => {
    await render([aRecord({ amountMinor: 1250, storageId: 3 })]);

    expect(root().querySelector('.amount')?.textContent.trim()).toBe('12.50 USD');
    expect(root().textContent).toContain('ZZ-bank');
  });

  it('names each record period beside its day when asked', async () => {
    fixture.componentRef.setInput('showPeriod', true);
    await render([aRecord({ periodStart: '2026-10-16', periodEnd: '2026-11-15' })]);

    expect(root().querySelector('.period')?.textContent.trim()).toBe('October 2026');
  });

  it('has no Delete button', async () => {
    await render([aRecord()]);

    expect(root().querySelectorAll('button')).toHaveLength(0);
  });
});
