import { TestBed } from '@angular/core/testing';
import { LastUsed } from './last-used';

describe('LastUsed', () => {
  let lastUsed: LastUsed;

  beforeEach(() => {
    localStorage.clear();
    lastUsed = TestBed.inject(LastUsed);
  });

  afterEach(() => localStorage.clear());

  it('gives back what a user wrote, apart from another user', () => {
    lastUsed.write(7, { category: 'ZZ-daily', account: 3 });
    lastUsed.write(8, { category: 'ZZ-rent' });

    expect(lastUsed.read(7)).toEqual({ category: 'ZZ-daily', account: 3 });
    expect(lastUsed.read(8)).toEqual({ category: 'ZZ-rent' });
    expect(lastUsed.read(9)).toEqual({});
  });

  it('keeps the other field when one is written', () => {
    lastUsed.write(7, { category: 'ZZ-daily', account: 3 });
    lastUsed.write(7, { account: 4 });

    expect(lastUsed.read(7)).toEqual({ category: 'ZZ-daily', account: 4 });
  });

  it('ignores stored text of the wrong shape', () => {
    localStorage.setItem('money-flow.last-used', '{"7":{"category":5,"account":"x"}}');
    expect(lastUsed.read(7)).toEqual({});

    localStorage.setItem('money-flow.last-used', 'not json');
    expect(lastUsed.read(7)).toEqual({});
  });
});
