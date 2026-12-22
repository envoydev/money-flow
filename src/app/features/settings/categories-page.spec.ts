import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Names } from '../../core/api/api-types';
import { I18n } from '../../core/i18n/i18n';
import { CATEGORY_ICONS } from '../../core/icon/icons';
import { RecordsChanged } from '../../core/records-changed';
import { CategoriesPage } from './categories-page';
import { CATEGORIES_MESSAGES } from './settings.messages';

const NAMES: Names = { blocks: ['daily', 'ZZ-Car'], labels: ['ZZ-fuel'], icons: [] };

describe('CategoriesPage', () => {
  let fixture: ComponentFixture<CategoriesPage>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const field = (kind: string): HTMLInputElement => root().querySelector(`#new-${kind}`)!;
  const status = (kind: string): string =>
    field(kind).closest('form')?.querySelector('[role="status"]')?.textContent.trim() ?? '';
  const alert = (kind: string): string =>
    field(kind).closest('form')?.querySelector('[role="alert"]')?.textContent.trim() ?? '';
  const pickButton = (name: string): HTMLButtonElement | null =>
    root().querySelector(`button[aria-label="Choose an icon for ${name}"]`);
  const options = (): HTMLElement[] => [...root().querySelectorAll<HTMLElement>('[role="option"]')];
  const option = (label: string): HTMLElement =>
    options().find((o) => o.getAttribute('aria-label') === label)!;

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function flushNames(names: Names = NAMES): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      http.expectOne('/api/names').flush(names);
    });
    await settle();
  }

  async function add(kind: string, text: string): Promise<void> {
    field(kind).value = text;
    field(kind).dispatchEvent(new Event('input'));
    await settle();
    field(kind)
      .closest('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function create(lang: 'en' | 'uk' = 'en', names: Names = NAMES): Promise<void> {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    TestBed.inject(I18n).setLang(lang);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CategoriesPage);
    fixture.detectChanges();
    await flushNames(names);
  }

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('tells a saving and a spending category of the same name apart', async () => {
    await create('en', { ...NAMES, blocks: ['pot:ZZ-Car', 'savings:ZZ-Car'] });

    const links = [...root().querySelectorAll<HTMLAnchorElement>('.category-card a')];
    expect(links.map((a) => a.textContent.trim())).toEqual([
      'ZZ-Car (spending)',
      'ZZ-Car (savings)',
    ]);
  });

  it('links back to Settings', async () => {
    await create();

    const back = root().querySelector<HTMLAnchorElement>('app-back-link a');
    expect(back?.getAttribute('href')).toBe('/settings');
    expect(back?.textContent.trim()).toBe('Back to Settings');
  });

  it('keeps the empty status messages readable to a screen reader', async () => {
    await create();

    const regions = [...root().querySelectorAll<HTMLElement>('.icon-status, .status')];
    expect(regions).toHaveLength(3);
    expect(regions.map((region) => getComputedStyle(region).display)).not.toContain('none');
  });

  it('lists the categories as links to their records and the labels as chips', async () => {
    await create();

    const links = [...root().querySelectorAll<HTMLAnchorElement>('.category-card a')];
    expect(links.map((a) => a.textContent.trim())).toEqual(['Everyday', 'ZZ-Car']);
    expect(links[1]?.getAttribute('href')).toBe('/transactions?category=ZZ-Car');
    expect([...root().querySelectorAll('.chip')].map((c) => c.textContent.trim())).toEqual([
      'ZZ-fuel',
    ]);
  });

  it('adds a category, says so, reloads the lists and focuses the empty field', async () => {
    await create();
    await add('category', '  ZZ-Trip ');

    const req = http.expectOne('/api/categories');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ name: 'ZZ-Trip' });
    req.flush({ name: 'ZZ-Trip', created: true }, { status: 201, statusText: 'Created' });
    await settle();
    await flushNames({ ...NAMES, blocks: [...NAMES.blocks, 'ZZ-Trip'] });

    expect(status('category')).toBe('Added.');
    expect(field('category').value).toBe('');
    expect(document.activeElement).toBe(field('category'));
    expect(root().querySelectorAll('.category-card')).toHaveLength(3);
  });

  it('names the stored spelling when the category exists in another case', async () => {
    await create();
    await add('category', 'zz-car');

    http
      .expectOne('/api/categories')
      .flush({ name: 'ZZ-Car', created: false }, { status: 200, statusText: 'OK' });
    await settle();
    await flushNames();

    expect(status('category')).toBe('Already there as ZZ-Car.');
  });

  it('shows the text of a refused label', async () => {
    await create();
    await add('label', 'Pot');

    http
      .expectOne('/api/labels')
      .flush(
        { error: { code: 'validation_failed', message: 'm', reason: 'label_reserved' } },
        { status: 400, statusText: 'Bad Request' },
      );
    await vi.waitFor(async () => {
      await settle();
      expect(alert('label')).toBe("Error: This name is kept for the sheets' own marks.");
    });
  });

  it('posts nothing for an empty name and shows the required error', async () => {
    await create();
    await add('label', '   ');

    http.expectNone('/api/labels');
    expect(field('label').closest('form')?.textContent).toContain('Enter a name.');
  });

  it("refuses '-' as a category before it is sent", async () => {
    await create();
    await add('category', '-');

    http.expectNone('/api/categories');
    expect(field('category').closest('form')?.textContent).toContain(
      "'-' is kept for records with no category.",
    );
  });

  it('offers an icon picker for your own category and none for a workbook one', async () => {
    await create();

    expect(pickButton('Everyday')).toBeNull();
    expect(pickButton('ZZ-Car')).not.toBeNull();
  });

  it('sends the picked icon, reloads the names and says it is saved', async () => {
    await create();
    pickButton('ZZ-Car')!.click();
    await settle();

    expect(options()).toHaveLength(Object.keys(CATEGORY_ICONS).length);
    option('Car').click();
    await settle();

    const req = http.expectOne('/api/categories');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ name: 'ZZ-Car', icon: 'car' });
    req.flush({ name: 'ZZ-Car', icon: 'car' });
    await settle();
    await flushNames({ ...NAMES, icons: [{ name: 'ZZ-Car', icon: 'car' }] });

    expect(root().querySelector('.icon-status')?.textContent.trim()).toBe(
      'The icon of ZZ-Car is saved.',
    );
    expect(root().querySelector('[role="listbox"]')).toBeNull();
  });

  it('marks the current icon as selected and sends null for the default icon', async () => {
    await create('en', { ...NAMES, icons: [{ name: 'ZZ-Car', icon: 'bus' }] });
    pickButton('ZZ-Car')!.click();
    await settle();

    expect(option('Bus').getAttribute('aria-selected')).toBe('true');
    expect(option('Car').getAttribute('aria-selected')).toBe('false');
    root().querySelector<HTMLButtonElement>('button.default-icon')!.click();
    await settle();

    const req = http.expectOne('/api/categories');
    expect(req.request.body).toEqual({ name: 'ZZ-Car', icon: null });
    req.flush({ name: 'ZZ-Car', icon: null });
    await settle();
    await flushNames();
  });

  it('moves between the icons with the arrow keys', async () => {
    await create();
    pickButton('ZZ-Car')!.click();
    await settle();

    const list = root().querySelector<HTMLElement>('[role="listbox"]')!;
    const first = document.activeElement;
    list.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', keyCode: 39, bubbles: true }),
    );
    await settle();

    const before = options().indexOf(first as HTMLElement);
    expect(before).toBe(0);
    expect(options().indexOf(document.activeElement as HTMLElement)).toBe(before + 1);
  });

  it('shows a refused icon change as an error', async () => {
    await create();
    pickButton('ZZ-Car')!.click();
    await settle();
    option('Car').click();
    await settle();

    http
      .expectOne('/api/categories')
      .flush(
        { error: { code: 'validation_failed', message: 'ZZ-bad icon' } },
        { status: 400, statusText: 'Bad Request' },
      );
    await vi.waitFor(async () => {
      await settle();
      expect(root().querySelector('.icon-error')?.textContent).toContain('ZZ-bad icon');
    });
  });

  it('names every icon in both languages', () => {
    for (const lang of ['en', 'uk'] as const) {
      const names: Readonly<Record<string, string>> = CATEGORIES_MESSAGES[lang].iconNames;
      for (const key of Object.keys(CATEGORY_ICONS)) expect(names[key]).toBeTruthy();
    }
  });

  it('speaks only Ukrainian in uk mode, the icon names included', async () => {
    await create('uk');
    root().querySelector<HTMLButtonElement>('.pick')?.click();
    await settle();

    expect(root().textContent).toContain('Щоденні витрати');
    expect(root().querySelector('app-back-link a')?.textContent.trim()).toBe(
      'Назад до налаштувань',
    );
    expect(options()).toHaveLength(Object.keys(CATEGORY_ICONS).length);
    expectNoEnglish(root(), ['ZZ-Car', 'ZZ-fuel']);
  });

  const twoOwn: Names = { ...NAMES, blocks: ['ZZ-Car', 'ZZ-Trip'] };

  async function saveThenOpenAnother(): Promise<TestRequest> {
    await create('en', twoOwn);
    pickButton('ZZ-Car')!.click();
    await settle();
    option('Paw').click();
    await settle();
    const save = http.expectOne((req) => req.method === 'PATCH');
    pickButton('ZZ-Trip')!.click();
    await settle();
    return save;
  }

  const openBox = (): string => root().querySelector('.picker h3')?.textContent.trim() ?? '';

  it('leaves the box of another category open when a save ends', async () => {
    const save = await saveThenOpenAnother();
    save.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    await flushNames(twoOwn);

    expect(openBox()).toBe('Icons for ZZ-Trip');
    expect(root().querySelector('.icon-status')?.textContent.trim()).toBe(
      'The icon of ZZ-Car is saved.',
    );
  });

  it('puts no error of one category in the box of another', async () => {
    const save = await saveThenOpenAnother();
    save.error(new ProgressEvent('error'));
    await settle();

    expect(openBox()).toBe('Icons for ZZ-Trip');
    expect(root().querySelector('.icon-error')).toBeNull();
    await flushNames(twoOwn);
  });

  const missed = (): string =>
    root().querySelector('.missed-error[role="alert"]')?.textContent.trim() ?? '';
  const refuse = (request: TestRequest): void =>
    request.flush(
      { error: { code: 'validation_failed', message: 'ZZ-bad icon' } },
      { status: 400, statusText: 'Bad Request' },
    );

  it('names the category of a save that failed while another picker is open', async () => {
    refuse(await saveThenOpenAnother());
    await pump();

    expect(missed()).toContain('Icons for ZZ-Car');
    expect(missed()).toContain('ZZ-bad icon');
    expect(root().querySelector('.picker [role="alert"]')).toBeNull();
  });

  it('names the category of a save that failed after its picker was closed', async () => {
    await create('en', twoOwn);
    const save = await pick('ZZ-Car', 'Paw');
    pickButton('ZZ-Car')!.click();
    await settle();

    refuse(save);
    await pump();

    expect(root().querySelector('.picker')).toBeNull();
    expect(missed()).toContain('Icons for ZZ-Car');
  });

  it('says in Ukrainian whose icon was not saved', async () => {
    await create('uk', twoOwn);
    const choose = (name: string): HTMLButtonElement =>
      root().querySelector<HTMLButtonElement>(`button.pick[data-name="${name}"]`)!;
    choose('ZZ-Car').click();
    await settle();
    option(CATEGORIES_MESSAGES.uk.iconNames.paw).click();
    await settle();
    const save = http.expectOne((req) => req.method === 'PATCH');
    choose('ZZ-Car').click();
    await settle();

    save.flush(null, { status: 500, statusText: 'Server Error' });
    await pump();

    expect(missed()).toContain('Значки для ZZ-Car');
    expectNoEnglish(root(), ['ZZ-Car', 'ZZ-Trip', 'ZZ-fuel']);
  });

  it('reads the list again when the answer to an icon save is lost', async () => {
    await create('en', twoOwn);
    (await pick('ZZ-Car', 'Paw')).error(new ProgressEvent('error'));
    await settle();

    await flushNames({ ...twoOwn, icons: [{ name: 'ZZ-Car', icon: 'paw' }] });

    expect(option('Paw').getAttribute('aria-selected')).toBe('true');
    expect(root().querySelector('.picker .icon-error')).not.toBeNull();
  });

  async function pump(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    TestBed.tick();
    fixture.detectChanges();
  }

  async function pick(name: string, icon: string): Promise<TestRequest> {
    pickButton(name)!.click();
    await pump();
    option(icon).click();
    await pump();
    return http.expectOne((req) => req.method === 'PATCH');
  }

  it('reads the names again for an icon saved while they load', async () => {
    await create('en', twoOwn);
    (await pick('ZZ-Car', 'Paw')).flush(null, { status: 204, statusText: 'No Content' });
    await pump();
    const first = http.expectOne('/api/names');

    (await pick('ZZ-Trip', 'Car')).flush(null, { status: 204, statusText: 'No Content' });
    await pump();
    first.flush(twoOwn);

    await flushNames(twoOwn);
  });

  it('takes no second pick while a save runs, and takes it afterwards', async () => {
    const save = await saveThenOpenAnother();
    const list = (): HTMLElement => root().querySelector<HTMLElement>('[role="listbox"]')!;
    const standard = (): HTMLButtonElement =>
      root().querySelector<HTMLButtonElement>('button.default-icon')!;

    option('Car').click();
    await settle();

    expect(list().getAttribute('aria-disabled')).toBe('true');
    expect(standard().getAttribute('aria-disabled')).toBe('true');
    expect(option('Car').getAttribute('aria-selected')).toBe('false');

    save.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    await flushNames(twoOwn);

    expect(list().getAttribute('aria-disabled')).toBe('false');
    expect(standard().getAttribute('aria-disabled')).not.toBe('true');
  });

  it('keeps the grid, the open picker, its mark and the focus when a later read fails', async () => {
    await create('en', { ...NAMES, icons: [{ name: 'ZZ-Car', icon: 'bus' }] });
    pickButton('ZZ-Car')!.click();
    await settle();
    const list = root().querySelector<HTMLElement>('[role="listbox"]')!;
    list.focus();
    const focused = document.activeElement;

    TestBed.inject(RecordsChanged).notify();
    await vi.waitFor(() => {
      TestBed.tick();
      http.expectOne('/api/names').flush(null, { status: 500, statusText: 'Server Error' });
    });
    await settle();

    expect(root().querySelector('[role="alert"]')?.textContent).toContain('could not be loaded');
    expect(pickButton('ZZ-Car')).not.toBeNull();
    expect(option('Bus').getAttribute('aria-selected')).toBe('true');
    expect(list.contains(focused)).toBe(true);
    expect(document.activeElement).toBe(focused);
  });

  it('reads the names again after a record is saved elsewhere', async () => {
    await create();
    TestBed.inject(RecordsChanged).notify();

    await flushNames({ ...NAMES, labels: ['ZZ-new'] });

    expect(root().querySelector('.chip')?.textContent.trim()).toBe('ZZ-new');
  });
});
