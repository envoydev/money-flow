import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENCIES, aCategory } from '../../../testing/api-fixtures';
import { knowNames } from '../../../testing/known-names';
import { NewSavingForm } from './new-saving-form';

describe('NewSavingForm', () => {
  let fixture: ComponentFixture<NewSavingForm>;
  let http: HttpTestingController;
  let created: number;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const input = (id: string): HTMLInputElement | null => root().querySelector(`#${id}`);
  const alert = (): string | undefined => root().querySelector('[role="alert"]')?.textContent;

  function type(id: string, text: string): void {
    expect(input(id)).not.toBeNull();
    input(id)!.value = text;
    input(id)!.dispatchEvent(new Event('input'));
  }

  async function submit(): Promise<void> {
    root()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
    await Promise.resolve();
  }

  const request = (method: string): Promise<TestRequest> =>
    vi.waitFor(() => http.expectOne((req) => req.method === method));

  async function finish(): Promise<void> {
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root().querySelector('button[type="submit"]')?.ariaDisabled).not.toBe('true');
    });
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(NewSavingForm);
    fixture.componentRef.setInput('currencies', CURRENCIES);
    fixture.componentRef.setInput('existing', ['savings:ZZ-Trip']);
    created = 0;
    fixture.componentInstance.created.subscribe(() => created++);
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  it('sends the Ukrainian name typed beside the name', async () => {
    type('saving-name', 'ZZ-Car');
    type('saving-name-uk', ' ЗЗ-Авто ');
    await submit();

    const post = await request('POST');
    expect(post.request.body).toEqual({ name: 'ZZ-Car', nameUk: 'ЗЗ-Авто' });
    post.flush({ category: 'savings:ZZ-Car', created: true });
    await finish();

    expect(created).toBe(1);
  });

  it('sends none for an empty field', async () => {
    type('saving-name', 'ZZ-Car');
    type('saving-name-uk', '  ');
    await submit();

    const post = await request('POST');
    expect(post.request.body).toEqual({ name: 'ZZ-Car' });
    post.flush({ category: 'savings:ZZ-Car', created: true });
    await finish();
  });

  it('refuses a Ukrainian name of 61 characters', async () => {
    type('saving-name', 'ZZ-Car');
    type('saving-name-uk', 'Я'.repeat(61));
    await submit();
    await fixture.whenStable();

    http.expectNone('/api/savings');
    expect(root().querySelector('#saving-name-uk-error')?.textContent).toContain('60');
  });

  it('refuses a name that is the Ukrainian name of another saving', async () => {
    await knowNames({ categories: [aCategory('savings:ZZ-Trip', 'savings', null, 'ЗЗ-Подорож')] });
    type('saving-name', 'зз-подорож');
    await submit();
    await fixture.whenStable();

    http.expectNone('/api/savings');
    expect(alert()).toContain('A saving with this name exists already.');
  });

  it('takes the Ukrainian name of a category that is no saving', async () => {
    await knowNames({ categories: [aCategory('ZZ-Trip', 'custom', null, 'ЗЗ-Подорож')] });
    type('saving-name', 'ЗЗ-Подорож');
    await submit();

    (await request('POST')).flush({ category: 'savings:ЗЗ-Подорож', created: true });
    await finish();

    expect(created).toBe(1);
  });

  it('stores the goal on a second Save of its own saving, named the same in both fields', async () => {
    type('saving-name', 'ЗЗ-Авто');
    type('saving-name-uk', 'ЗЗ-Авто');
    type('new-goal-target', '100');
    await submit();
    (await request('POST')).flush({ category: 'savings:ЗЗ-Авто', created: true });
    (await request('PUT')).flush(null, { status: 500, statusText: 'Server Error' });
    await finish();
    await knowNames({ categories: [aCategory('savings:ЗЗ-Авто', 'savings', null, 'ЗЗ-Авто')] });

    await submit();
    (await request('POST')).flush({ category: 'savings:ЗЗ-Авто', created: false });
    (await request('PUT')).flush({ targetMinor: 10000, dueOn: null });
    await finish();

    expect(alert()).toBeUndefined();
    expect(created).toBe(1);
  });
});
