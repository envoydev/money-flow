import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { LabelsField } from './labels-field';

describe('LabelsField', () => {
  let fixture: ComponentFixture<LabelsField>;
  let changes: string[][];

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const input = (): HTMLInputElement => root().querySelector('input')!;

  async function render(labels: string[]): Promise<void> {
    fixture.componentRef.setInput('labels', labels);
    fixture.componentRef.setInput('suggestions', ['ZZ-food', 'ZZ-rent']);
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
});
