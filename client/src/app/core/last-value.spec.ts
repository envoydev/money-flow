import { resource, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { lastValue } from './last-value';

describe('lastValue', () => {
  const key = signal('ZZ-a');
  let answer: () => Promise<string>;

  function read() {
    return TestBed.runInInjectionContext(() => {
      const source = resource({ params: () => key(), loader: () => answer() });
      return { source, last: lastValue(source, key) };
    });
  }

  async function settle(): Promise<void> {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  }

  beforeEach(() => {
    key.set('ZZ-a');
    answer = () => Promise.resolve('first');
  });

  it('keeps the value when the same thing is read again and fails', async () => {
    const { source, last } = read();
    await settle();
    expect(last()).toBe('first');

    answer = () => Promise.reject(new Error('ZZ-offline'));
    source.reload();
    await settle();

    expect(source.error()).toBeDefined();
    expect(last()).toBe('first');
  });

  it('takes the value of a later read that works', async () => {
    const { source, last } = read();
    await settle();
    answer = () => Promise.reject(new Error('ZZ-offline'));
    source.reload();
    await settle();

    answer = () => Promise.resolve('second');
    source.reload();
    await settle();

    expect(last()).toBe('second');
  });

  it('drops the value when the key changes, also when that read fails', async () => {
    const { last } = read();
    await settle();
    expect(last()).toBe('first');

    answer = () => Promise.reject(new Error('ZZ-offline'));
    key.set('ZZ-b');
    expect(last()).toBeUndefined();
    await settle();

    expect(last()).toBeUndefined();
  });

  it('has no value while the first read fails', async () => {
    answer = () => Promise.reject(new Error('ZZ-offline'));
    const { last } = read();
    await settle();

    expect(last()).toBeUndefined();
  });
});
