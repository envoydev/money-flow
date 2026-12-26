import { TestBed } from '@angular/core/testing';
import { AddDraft, AddDraftStore } from './add-draft';

const DRAFT: AddDraft = {
  kind: 'income',
  occurredOn: '2026-12-07',
  amount: '12.30',
  refund: false,
  currency: 'UAH',
  note: 'Bread',
  category: 'ZZ-daily',
  accountId: '3',
  saving: 'savings:ZZ',
  labels: ['ZZ-food'],
  counted: false,
  cameBack: false,
  notPaid: false,
  leftOver: true,
};

describe('AddDraftStore', () => {
  let store: AddDraftStore;

  beforeEach(() => {
    sessionStorage.clear();
    store = TestBed.inject(AddDraftStore);
  });

  afterEach(() => vi.restoreAllMocks());

  it('gives a saved draft back once to the same user', () => {
    store.save(7, DRAFT);
    expect(store.take(7)).toEqual(DRAFT);
    expect(store.take(7)).toBeUndefined();
  });

  it('drops a draft from before a saving could pay', () => {
    const { saving: _saving, ...old } = DRAFT;
    sessionStorage.setItem('money-flow.add-draft', JSON.stringify({ userId: 7, draft: old }));

    expect(store.take(7)).toBeUndefined();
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

  it('ignores a draft of the old record form without an error', () => {
    const old = {
      occurredOn: '2026-12-07',
      amount: '5',
      refund: false,
      currency: 'UAH',
      direction: 'spend',
      label: '',
      storageId: '',
      block: 'ZZ-daily',
      labels: [],
      counted: true,
    };
    sessionStorage.setItem('money-flow.add-draft', JSON.stringify({ userId: 7, draft: old }));

    expect(store.take(7)).toBeUndefined();
  });

  it('ignores text that is not JSON', () => {
    sessionStorage.setItem('money-flow.add-draft', '{');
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
