import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { NameUkForm } from './name-uk-form';

describe('NameUkForm', () => {
  let fixture: ComponentFixture<NameUkForm>;
  let saved: (string | null)[];
  let cancelled: number;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const field = (): HTMLInputElement | null => root().querySelector('input');
  const button = (type: string): HTMLButtonElement | null =>
    root().querySelector(`button[type="${type}"]`);

  async function set(inputs: Record<string, unknown>): Promise<void> {
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    await fixture.whenStable();
  }

  async function type(text: string): Promise<void> {
    field()!.value = text;
    field()!.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  async function submit(): Promise<void> {
    root()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
  }

  beforeEach(async () => {
    fixture = TestBed.createComponent(NameUkForm);
    saved = [];
    cancelled = 0;
    fixture.componentInstance.saved.subscribe((name) => saved.push(name));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    await set({ name: 'ZZ-Car', shownAs: 'ZZ-Car', nameUk: 'ЗЗ-авто' });
  });

  afterEach(() => localStorage.clear());

  it('starts with the present Ukrainian name and sends the new one trimmed', async () => {
    expect(field()?.value).toBe('ЗЗ-авто');

    await type('  ЗЗ-машина ');
    await submit();

    expect(saved).toEqual(['ЗЗ-машина']);
  });

  it('sends null for an emptied field', async () => {
    expect(field()?.value).toBe('ЗЗ-авто');

    await type('  ');
    await submit();

    expect(saved).toEqual([null]);
  });

  it('takes 60 characters and refuses 61', async () => {
    expect(field()).not.toBeNull();

    await type('Я'.repeat(61));
    await submit();
    expect(saved).toEqual([]);
    expect(root().querySelector('mat-error')?.textContent).toContain('60');

    await type('Я'.repeat(60));
    await submit();
    expect(saved).toEqual(['Я'.repeat(60)]);
  });

  it('starts again for another name and keeps the typed text for the same one', async () => {
    expect(field()?.value).toBe('ЗЗ-авто');
    await type('ЗЗ-інше');

    await set({ nameUk: 'ЗЗ-нове' });
    expect(field()?.value).toBe('ЗЗ-інше');

    await set({ name: 'ZZ-Bus', shownAs: 'ZZ-Bus', nameUk: null });
    expect(field()?.value).toBe('');
  });

  it('takes a newer Ukrainian name while nothing is typed', async () => {
    await set({ nameUk: 'ЗЗ-нове' });

    expect(field()?.value).toBe('ЗЗ-нове');
  });

  it('tells its page when the text changes', async () => {
    let edits = 0;
    fixture.componentInstance.edited.subscribe(() => edits++);

    await type('ЗЗ-інше');

    expect(edits).toBe(1);
  });

  it('sends nothing while a save runs', async () => {
    await set({ busy: true });
    expect(button('submit')?.getAttribute('aria-disabled')).toBe('true');

    await submit();

    expect(saved).toEqual([]);
  });

  it('tells its page about Cancel and shows the error it is given', async () => {
    await set({ error: 'ZZ refused' });
    expect(root().querySelector('[role="alert"]')?.textContent).toContain('ZZ refused');

    button('button')!.click();

    expect(cancelled).toBe(1);
  });

  it('speaks only Ukrainian in the Ukrainian view', async () => {
    TestBed.inject(I18n).setLang('uk');
    await fixture.whenStable();

    expect(root().textContent).toContain('Назва українською');
    expectNoEnglish(root(), ['ZZ-Car']);
  });
});
