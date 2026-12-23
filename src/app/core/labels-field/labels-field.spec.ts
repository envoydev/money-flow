import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aLabel } from '../../../testing/api-fixtures';
import { knowNames } from '../../../testing/known-names';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Label } from '../api/api-types';
import { I18n } from '../i18n/i18n';
import { LabelsField } from './labels-field';

describe('LabelsField', () => {
  let fixture: ComponentFixture<LabelsField>;
  let changes: string[][];
  let known: Label[];

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const input = (): HTMLInputElement => root().querySelector('input')!;

  async function render(labels: string[]): Promise<void> {
    fixture.componentRef.setInput('labels', labels);
    fixture.componentRef.setInput('suggestions', known);
    await fixture.whenStable();
  }

  async function typeAndAdd(text: string): Promise<void> {
    input().value = text;
    input().dispatchEvent(new Event('input'));
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(() => {
    known = [aLabel('ZZ-food'), aLabel('ZZ-rent')];
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(LabelsField);
    changes = [];
    fixture.componentInstance.labels.subscribe((labels) => changes.push([...labels]));
  });

  it('adds a typed label as a chip on Enter and clears the box', async () => {
    await render(['ZZ-food']);

    await typeAndAdd(' ZZ-bread ');

    expect(changes).toEqual([['ZZ-food', 'ZZ-bread']]);
    expect(input().value).toBe('');
  });

  it('says a label is already there instead of adding it twice', async () => {
    await render(['ZZ-food']);

    await typeAndAdd('ZZ-food');

    expect(changes).toEqual([]);
    expect(root().querySelector('.field-error')?.textContent).toContain('already a label');
  });

  it('removes a chip with its button', async () => {
    await render(['ZZ-food', 'ZZ-rent']);

    root().querySelector<HTMLButtonElement>('button[aria-label="Remove label ZZ-food"]')?.click();
    await fixture.whenStable();

    expect(changes).toEqual([['ZZ-rent']]);
  });

  it('takes the same label in another case as the one already there', async () => {
    await render(['ZZ-food']);

    await typeAndAdd('zz-FOOD');

    expect(changes).toEqual([]);
    expect(root().querySelector('.field-error')?.textContent).toContain('already a label');
  });

  it('clears the error and keeps the keyboard in the box when a label is removed', async () => {
    document.body.append(root());
    await render(['ZZ-food', 'ZZ-rent']);
    await typeAndAdd('ZZ-food');
    const remove = root().querySelector<HTMLButtonElement>('.remove')!;

    remove.focus();
    remove.click();
    await fixture.whenStable();

    expect(root().querySelector('.field-error')).toBeNull();
    expect(document.activeElement).toBe(input());
    root().remove();
  });

  it('announces the error', async () => {
    await render(['ZZ-food']);

    await typeAndAdd('ZZ-food');

    expect(root().querySelector('.field-error')?.getAttribute('role')).toBe('alert');
  });

  describe('typed text that is not a label yet', () => {
    async function type(text: string): Promise<void> {
      input().value = text;
      input().dispatchEvent(new Event('input'));
      await fixture.whenStable();
    }

    it('is told to the form around it', async () => {
      await render([]);
      expect(fixture.componentInstance.pending()).toBe('');

      await type(' ZZ-bread ');

      expect(fixture.componentInstance.pending()).toBe('ZZ-bread');
    });

    it('becomes a label when the form takes it before a save', async () => {
      await render(['ZZ-food']);
      await type('ZZ-bread');

      expect(fixture.componentInstance.takePending()).toBe(true);

      expect(changes).toEqual([['ZZ-food', 'ZZ-bread']]);
    });

    it('is taken without a second copy when the label is there already', async () => {
      await render(['ZZ-food']);
      await type('zz-food');

      expect(fixture.componentInstance.takePending()).toBe(true);
      await fixture.whenStable();

      expect(changes).toEqual([]);
      expect(input().value).toBe('');
      expect(root().querySelector('.field-error')).toBeNull();
    });

    it('does not hold the save after the refused text was deleted', async () => {
      await render(['ZZ-food']);
      await typeAndAdd('ZZ-food');
      await type('');

      expect(fixture.componentInstance.takePending()).toBe(true);
      await fixture.whenStable();

      expect(root().querySelector('.field-error')).toBeNull();
    });

    it('holds the save and says why when it cannot be a label', async () => {
      await render([]);
      await type('Z'.repeat(61));

      expect(fixture.componentInstance.takePending()).toBe(false);
      await fixture.whenStable();

      expect(changes).toEqual([]);
      expect(root().querySelector('.field-error')).not.toBeNull();
    });
  });

  it('offers the known labels as suggestions', async () => {
    await render([]);

    const options = Array.from(root().querySelectorAll('datalist option')).map((o) =>
      o.getAttribute('value'),
    );
    expect(options).toEqual(['ZZ-food', 'ZZ-rent']);
  });

  it('speaks only Ukrainian in uk mode, the duplicate error and remove names included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await render(['ZZ-food']);

    await typeAndAdd('ZZ-food');

    expect(root().querySelector('.field-error')?.textContent).toContain('ZZ-food');
    expect(root().querySelector('.remove')?.getAttribute('aria-label')).toBe(
      'Прибрати мітку ZZ-food',
    );
    expectNoEnglish(root(), ['ZZ-food']);
    localStorage.clear();
  });

  it('shows an error already on screen in the language switched to', async () => {
    await render(['ZZ-food']);
    await typeAndAdd('ZZ-food');

    TestBed.inject(I18n).setLang('uk');
    await fixture.whenStable();

    expect(root().querySelector('.field-error')?.textContent).toContain('вже');
    localStorage.clear();
  });

  describe('with Ukrainian names', () => {
    beforeEach(async () => {
      known = [aLabel('ZZ-food', 'ЗЗ-їжа'), aLabel('ZZ-rent')];
      await knowNames({ labels: known });
      TestBed.inject(I18n).setLang('uk');
    });

    afterEach(() => localStorage.clear());

    it('shows a chip and a suggestion by the Ukrainian name', async () => {
      await render(['ZZ-food']);

      expect(root().querySelector('.chip span')?.textContent).toBe('ЗЗ-їжа');
      expect(root().querySelector('.remove')?.getAttribute('aria-label')).toBe(
        'Прибрати мітку ЗЗ-їжа',
      );
      const options = [...root().querySelectorAll('datalist option')].map((o) =>
        o.getAttribute('value'),
      );
      expect(options.sort()).toEqual(['ZZ-rent', 'ЗЗ-їжа']);
    });

    it('adds no label for a Ukrainian name that two have', async () => {
      known = [aLabel('ZZ-food', 'ЗЗ'), aLabel('ZZ-rent', 'ЗЗ')];
      await knowNames({ labels: known });
      await render([]);

      await typeAndAdd('ЗЗ');

      expect(changes).toEqual([]);
      expect(root().querySelector('.field-error')?.textContent).toContain('кілька міток');
      await typeAndAdd('ЗЗ (ZZ-rent)');
      expect(changes).toEqual([['ZZ-rent']]);
    });

    it('adds the stored label for a typed Ukrainian name, once', async () => {
      await render([]);

      await typeAndAdd('зз-Їжа');
      expect(changes).toEqual([['ZZ-food']]);

      await typeAndAdd('ЗЗ-їжа');
      expect(changes).toHaveLength(1);
      expect(root().querySelector('.field-error')?.textContent).toContain('ЗЗ-їжа');
    });
  });
});
