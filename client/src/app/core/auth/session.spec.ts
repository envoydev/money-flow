import { TestBed } from '@angular/core/testing';
import { aUser } from '../../../testing/api-fixtures';
import { Session } from './session';

describe('Session', () => {
  let session: Session;

  beforeEach(() => {
    session = TestBed.inject(Session);
  });

  it('starts unknown with no user', () => {
    expect(session.state()).toEqual({ kind: 'unknown' });
    expect(session.user()).toBeUndefined();
  });

  it('signIn holds the user', () => {
    const user = aUser();
    session.signIn(user);
    expect(session.state()).toEqual({ kind: 'signed-in', user });
    expect(session.user()).toBe(user);
  });

  it('signOut clears the user', () => {
    session.signIn(aUser());
    session.signOut();
    expect(session.state()).toEqual({ kind: 'signed-out' });
    expect(session.user()).toBeUndefined();
  });
});
