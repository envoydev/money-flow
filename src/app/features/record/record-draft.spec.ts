import { TestBed } from '@angular/core/testing';
import { RecordDraft, RecordDraftStore } from './record-draft';

const DRAFT: RecordDraft = {
  occurredOn: '2026-12-07',
  amount: '12.30',
  refund: false,
  currency: 'UAH',
  direction: 'spend',
  label: 'Bread',
  storageId: '3',
  block: 'ZZ-daily',
  labels: ['ZZ-food'],
  counted: false,
};

describe('RecordDraftStore', () => {
  let store: RecordDraftStore;

  beforeEach(() => {
    sessionStorage.clear();
    store = TestBed.inject(RecordDraftStore);
  });

  afterEach(() => vi.restoreAllMocks());

  it('gives a saved draft back once to the same user', () => {
    store.save(7, DRAFT);
    expect(store.take(7)).toEqual(DRAFT);
    expect(store.take(7)).toBeUndefined();
  });

  it('reads a draft saved before the counted mark as counted', () => {
    const { counted: _, ...old } = DRAFT;
    sessionStorage.setItem('money-flow.record-draft', JSON.stringify({ userId: 7, draft: old }));

    expect(store.take(7)).toEqual({ ...old, counted: true });
  });

  it('drops a draft saved for another user', () => {
    store.save(7, DRAFT);
    expect(store.take(8)).toBeUndefined();
    expect(store.take(7)).toBeUndefined();
  });

  it('forgets the draft on clear', () => {
    store.save(7, DRAFT);
    store.clear();
    expect(store.take(7)).toBeUndefined();
  });

  it('ignores a stored value that is not a draft', () => {
    sessionStorage.setItem('money-flow.record-draft', '{"userId":7,"draft":{"amount":5}}');
    expect(store.take(7)).toBeUndefined();
  });

  it('keeps working when sessionStorage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => store.save(7, DRAFT)).not.toThrow();
    expect(store.take(7)).toBeUndefined();
  });
});
