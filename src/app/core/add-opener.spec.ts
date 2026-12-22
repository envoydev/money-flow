import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AddOpener } from './add-opener';

describe('AddOpener', () => {
  it('holds the latest request until the shell takes it', () => {
    const opener = TestBed.inject(AddOpener);

    opener.open();
    opener.open({ tab: 'move', saving: 'savings:bank' });

    expect(opener.request()).toEqual({ tab: 'move', saving: 'savings:bank' });
    opener.close();
    expect(opener.request()).toBeNull();
  });

  it('asks for a spend when the caller names nothing', () => {
    const opener = TestBed.inject(AddOpener);

    opener.open();

    expect(opener.request()).toEqual({ tab: 'spend' });
  });

  it('is a new request each time, so the same one opens the form twice', () => {
    const opener = TestBed.inject(AddOpener);
    opener.open();
    const first = opener.request();

    opener.open();

    expect(opener.request()).not.toBe(first);
  });
});
