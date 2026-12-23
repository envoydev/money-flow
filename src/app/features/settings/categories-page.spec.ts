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
import { aCategory, aLabel } from '../../../testing/api-fixtures';
import { CATEGORY_ICONS } from '../../core/icon/icons';
import { RecordsChanged } from '../../core/records-changed';
import { CategoriesPage } from './categories-page';
import { CATEGORIES_MESSAGES } from './settings.messages';

const NAMES: Names = {
  categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car')],
  labels: [aLabel('ZZ-fuel')],
};

const withIcon = (icon: string): Names => ({
  ...NAMES,
  categories: [aCategory('daily', 'sheet'), aCategory('ZZ-Car', 'custom', icon)],
});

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

  async function create(
    lang: 'en' | 'uk' = 'en',
    names: Names = NAMES,
    answered = true,
  ): Promise<void> {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    TestBed.inject(I18n).setLang(lang);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CategoriesPage);
    fixture.detectChanges();
    if (answered) await flushNames(names);
  }

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('tells a saving and a spending category of the same name apart', async () => {
    await create('en', {
      ...NAMES,
      categories: [aCategory('pot:ZZ-Car', 'pot'), aCategory('savings:ZZ-Car', 'savings')],
    });

    const links = [...root().querySelectorAll<HTMLAnchorElement>('.category-card a')];
    expect(links.map((a) => a.textContent.trim())).toEqual([
      'ZZ-Car (spending)',
      'ZZ-Car (savings)',
    ]);
  });

  it('lets the user pick an icon for a plain category only, by its kind', async () => {
    await create('en', {
      ...NAMES,
      categories: [
        aCategory('daily', 'sheet'),
        aCategory('ZZ-Cafe', 'pot'),
        aCategory('ZZ-Bank', 'savings'),
        aCategory('ZZ-Car'),
      ],
    });

    const titles = [...root().querySelectorAll('button[aria-label^="Choose an icon for"]')];
    expect(titles.map((b) => b.getAttribute('aria-label'))).toEqual(['Choose an icon for ZZ-Car']);
  });

  it('links back to Settings', async () => {
    await create();

    const back = root().querySelector<HTMLAnchorElement>('app-back-link a');
    expect(back?.getAttribute('href')).toBe('/settings');
    expect(back?.textContent.trim()).toBe('Back to Settings');
  });

  it('keeps the empty status messages readable to a screen reader', async () => {
    await create();

    const regions = [
      ...root().querySelectorAll<HTMLElement>('.icon-status, .status, .name-status'),
    ];
    expect(regions).toHaveLength(5);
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
    await flushNames({ ...NAMES, categories: [...NAMES.categories, aCategory('ZZ-Trip')] });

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
    await flushNames(withIcon('car'));

    expect(root().querySelector('.icon-status')?.textContent.trim()).toBe(
      'The icon of ZZ-Car is saved.',
    );
    expect(root().querySelector('[role="listbox"]')).toBeNull();
  });

  it('marks the current icon as selected and sends null for the default icon', async () => {
    await create('en', withIcon('bus'));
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

  it('shows the Ukrainian names in the Ukrainian view, two of one name told apart', async () => {
    await create('uk', {
      categories: [
        aCategory('ZZ-Car', 'custom', null, 'ЗЗ-авто'),
        aCategory('ZZ-Bus', 'custom', null, 'ЗЗ-авто'),
        aCategory('daily', 'sheet', null, 'ЗЗ-щодня'),
      ],
      labels: [aLabel('ZZ-fuel', 'ЗЗ-пальне')],
    });

    const links = [...root().querySelectorAll<HTMLAnchorElement>('.category-card a')];
    expect(links.map((a) => a.textContent.trim())).toEqual([
      'ЗЗ-авто (ZZ-Car)',
      'ЗЗ-авто (ZZ-Bus)',
      'ЗЗ-щодня',
    ]);
    expect(root().querySelector('.chips .chip')?.textContent.trim()).toBe('ЗЗ-пальне');
  });

  describe('Ukrainian names', () => {
    const own: Names = {
      categories: [
        aCategory('daily', 'sheet'),
        aCategory('ZZ-Car', 'custom', null, 'ЗЗ-авто'),
        aCategory('savings:ZZ-Trip', 'savings', null, 'ЗЗ-подорож'),
      ],
      labels: [aLabel('ZZ-fuel', 'ЗЗ-пальне'), aLabel('ZZ-rent')],
    };
    const ukField = (kind: string): HTMLInputElement | null =>
      root().querySelector(`#new-${kind}-uk`);
    const editButton = (kind: string, name: string): HTMLButtonElement | null =>
      root().querySelector(`button.edit-uk[data-kind="${kind}"][data-name="${name}"]`);
    const editor = (): HTMLElement | null => root().querySelector('app-name-uk-form');
    const editorField = (): HTMLInputElement => editor()!.querySelector('input')!;

    async function addWithUk(kind: string, text: string, textUk: string): Promise<void> {
      expect(ukField(kind)).not.toBeNull();
      ukField(kind)!.value = textUk;
      ukField(kind)!.dispatchEvent(new Event('input'));
      await add(kind, text);
    }

    async function openEditor(kind: string, name: string): Promise<void> {
      expect(editButton(kind, name)).not.toBeNull();
      editButton(kind, name)!.click();
      await settle();
    }

    async function save(text: string): Promise<TestRequest> {
      editorField().value = text;
      editorField().dispatchEvent(new Event('input'));
      editor()!
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
      fixture.detectChanges();
      return vi.waitFor(() => http.expectOne((req) => req.method === 'PATCH'));
    }

    it('sends the one typed beside a new label, and empties both fields', async () => {
      await create('en', own);
      await addWithUk('label', 'ZZ-Bus', ' ЗЗ-Автобус ');

      const req = http.expectOne('/api/labels');
      expect(req.request.body).toEqual({ name: 'ZZ-Bus', nameUk: 'ЗЗ-Автобус' });
      req.flush({ name: 'ZZ-Bus', created: true });
      await settle();
      await flushNames(own);

      expect(field('label').value).toBe('');
      expect(ukField('label')!.value).toBe('');
      expect(status('label')).toBe('Added.');
    });

    it('sends none for an empty field', async () => {
      await create('en', own);
      await addWithUk('category', 'ZZ-Bus', '  ');

      const req = http.expectOne('/api/categories');
      expect(req.request.body).toEqual({ name: 'ZZ-Bus' });
      req.flush({ name: 'ZZ-Bus', created: true });
      await settle();
      await flushNames(own);
    });

    it('refuses 61 characters beside a new name', async () => {
      await create('en', own);
      await addWithUk('category', 'ZZ-Bus', 'Я'.repeat(61));

      http.expectNone('/api/categories');
      expect(root().querySelector('#new-category-uk-error')?.textContent).toContain('60');
    });

    it('makes no second name of a typed Ukrainian name, and says what it kept', async () => {
      await create('uk', own);
      await addWithUk('label', 'зз-Пальне', 'ЗЗ-інше');

      const req = http.expectOne('/api/labels');
      expect(req.request.body).toMatchObject({ name: 'ZZ-fuel' });
      req.flush({ name: 'ZZ-fuel', created: false });
      await settle();
      await flushNames(own);

      expect(status('label')).toBe('Уже є як ЗЗ-пальне. Назву українською не змінено.');
    });

    it('makes no second category of the shown title of a workbook one', async () => {
      await create('uk', own);
      await add('category', 'щоденні витрати');

      const req = http.expectOne('/api/categories');
      expect(req.request.body).toEqual({ name: 'daily' });
      req.flush({ name: 'daily', created: false });
      await settle();
      await flushNames(own);

      expect(status('category')).toBe('Уже є як Щоденні витрати.');
    });

    it('adds a category with the title of money set aside, but not with its Ukrainian name', async () => {
      const names = {
        ...own,
        categories: [
          aCategory('pot:ZZ-Bus', 'pot', null, 'ЗЗ-бус'),
          aCategory('pot:ZZ-Bike', 'pot'),
        ],
      };
      await create('en', names);
      const sent = async (typed: string): Promise<unknown> => {
        await add('category', typed);
        const req = http.expectOne('/api/categories');
        const body: unknown = req.request.body;
        req.flush({ name: typed, created: true });
        await settle();
        await flushNames(names);
        return body;
      };

      expect(await sent('ZZ-Bike')).toEqual({ name: 'ZZ-Bike' });
      expect(await sent('ZZ-Bus')).toEqual({ name: 'ZZ-Bus' });
      expect(await sent('зз-бус')).toEqual({ name: 'pot:ZZ-Bus' });
    });

    it('refuses a shared name that was typed before the names came', async () => {
      await create('uk', own, false);
      http.expectOne('/api/names').flush(null, { status: 500, statusText: 'Server Error' });
      await settle();

      await add('label', 'ЗЗ');
      http
        .expectOne('/api/names')
        .flush({ ...own, labels: [aLabel('ZZ-a', 'ЗЗ'), aLabel('ZZ-b', 'ЗЗ')] });
      await vi.waitFor(async () => {
        await settle();
        expect(root().querySelector('#new-label-error')?.textContent).toContain('кілька разів');
      });
      http.expectNone('/api/labels');
    });

    it('refuses a new name that two have as their Ukrainian name', async () => {
      await create('uk', { ...own, labels: [aLabel('ZZ-a', 'ЗЗ'), aLabel('ZZ-b', 'ЗЗ')] });
      await add('label', 'ЗЗ');

      http.expectNone('/api/labels');
      expect(root().querySelector('#new-label-error')?.textContent).toContain('кілька разів');
    });

    it('reads the names first when a name is added before they came', async () => {
      await create('uk', own, false);
      http.expectOne('/api/names').flush(null, { status: 500, statusText: 'Server Error' });
      await settle();

      await add('label', 'ЗЗ-пальне');
      http.expectNone('/api/labels');
      http.expectOne('/api/names').flush(own);
      const req = await vi.waitFor(() => http.expectOne('/api/labels'));

      expect(req.request.body).toEqual({ name: 'ZZ-fuel' });
      req.flush({ name: 'ZZ-fuel', created: false });
      await settle();
      await flushNames(own);
    });

    it('takes the Ukrainian name of a saving for a new category', async () => {
      await create('uk', own);
      await add('category', 'ЗЗ-подорож');

      const req = http.expectOne('/api/categories');
      expect(req.request.body).toEqual({ name: 'ЗЗ-подорож' });
      req.flush({ name: 'ЗЗ-подорож', created: true });
      await settle();
      await flushNames(own);
    });

    it('changes the one of a label, then says so and returns the focus', async () => {
      await create('en', own);
      await openEditor('label', 'ZZ-fuel');
      expect(editorField().value).toBe('ЗЗ-пальне');
      expect(document.activeElement).toBe(editorField());

      const patch = await save('ЗЗ-бензин');
      expect(patch.request.url).toBe('/api/labels');
      expect(patch.request.body).toEqual({ name: 'ZZ-fuel', nameUk: 'ЗЗ-бензин' });
      patch.flush({ name: 'ZZ-fuel', nameUk: 'ЗЗ-бензин' });
      await flushNames(own);

      expect(editor()).toBeNull();
      expect(document.activeElement).toBe(editButton('label', 'ZZ-fuel'));
      expect(root().textContent).toContain('The Ukrainian name is saved.');
    });

    it.each(['ЗЗ-а', 'ЗЗ-м', 'ЗЗ-я'])(
      'keeps the focus when the new name %s moves the label in the list',
      async (nameUk) => {
        const list = (fuel: string): Names => ({
          ...own,
          labels: [
            aLabel('ZZ-bus', 'ЗЗ-б'),
            aLabel('ZZ-fuel', fuel),
            aLabel('ZZ-gift', 'ЗЗ-к'),
            aLabel('ZZ-rent', 'ЗЗ-т'),
          ],
        });
        await create('uk', list('ЗЗ-в'));
        await openEditor('label', 'ZZ-fuel');

        (await save(nameUk)).flush({ name: 'ZZ-fuel', nameUk });
        await flushNames(list(nameUk));

        expect(document.activeElement).toBe(editButton('label', 'ZZ-fuel'));
      },
    );

    it.each(['ЗЗ-а', 'ЗЗ-я'])(
      'keeps the focus for %s when an older read of the list ends after the save',
      async (nameUk) => {
        const list = (fuel: string): Names => ({
          ...own,
          labels: [aLabel('ZZ-bus', 'ЗЗ-б'), aLabel('ZZ-fuel', fuel), aLabel('ZZ-rent', 'ЗЗ-т')],
        });
        await create('uk', list('ЗЗ-в'));
        await openEditor('label', 'ZZ-fuel');
        TestBed.inject(RecordsChanged).notify();
        await pump();
        const older = http.expectOne('/api/names');
        (await save(nameUk)).flush({ name: 'ZZ-fuel', nameUk });
        await pump();
        expect(document.activeElement).toBe(editButton('label', 'ZZ-fuel'));

        older.flush(list('ЗЗ-в'));
        await flushNames(list(nameUk));

        expect(document.activeElement).toBe(editButton('label', 'ZZ-fuel'));
      },
    );

    it('moves no focus on a later read when the one after the save failed', async () => {
      await create('uk', own);
      await openEditor('label', 'ZZ-fuel');
      (await save('ЗЗ-я')).flush({ name: 'ZZ-fuel', nameUk: 'ЗЗ-я' });
      await pump();
      http.expectOne('/api/names').flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      (document.activeElement as HTMLElement).blur();

      TestBed.inject(RecordsChanged).notify();
      await flushNames({ ...own, labels: [aLabel('ZZ-fuel', 'ЗЗ-я'), aLabel('ZZ-rent')] });

      expect(document.activeElement).toBe(document.body);
    });

    it('hides a refused save when the text changes', async () => {
      await create('en', own);
      await openEditor('label', 'ZZ-rent');
      (await save('ЗЗ')).flush(null, { status: 500, statusText: 'Server Error' });
      await vi.waitFor(async () => {
        await settle();
        expect(editor()!.querySelector('[role="alert"]')).not.toBeNull();
      });

      editorField().value = 'ЗЗ-інше';
      editorField().dispatchEvent(new Event('input', { bubbles: true }));
      await settle();

      expect(editor()!.querySelector('[role="alert"]')).toBeNull();
    });

    it('takes the one of a workbook category away', async () => {
      await create('en', own);
      await openEditor('category', 'daily');

      const patch = await save('');
      expect(patch.request.url).toBe('/api/categories');
      expect(patch.request.body).toEqual({ name: 'daily', nameUk: null });
      patch.flush({ name: 'daily', icon: null, nameUk: null });
      await flushNames(own);

      expect(root().textContent).toContain('The Ukrainian name is removed.');
    });

    it('returns the focus on Cancel', async () => {
      await create('en', own);
      await openEditor('label', 'ZZ-rent');

      editor()!.querySelector<HTMLButtonElement>('button[type="button"]')!.click();
      await settle();

      expect(editor()).toBeNull();
      expect(document.activeElement).toBe(editButton('label', 'ZZ-rent'));
    });

    it('shows a refused save in the open form, and reads no list', async () => {
      await create('en', own);
      await openEditor('label', 'ZZ-rent');

      (await save('ЗЗ')).flush(
        { error: { code: 'not_found', message: 'm', reason: 'label_missing' } },
        { status: 404, statusText: 'Not Found' },
      );
      await vi.waitFor(async () => {
        await settle();
        expect(editor()!.querySelector('[role="alert"]')?.textContent).toContain(
          'That label no longer exists.',
        );
      });
      http.expectNone('/api/names');
    });

    it('shows no error of one name in the form of another', async () => {
      await create('en', own);
      await openEditor('label', 'ZZ-rent');
      const patch = await save('ЗЗ');
      await openEditor('category', 'ZZ-Car');

      patch.flush(null, { status: 500, statusText: 'Server Error' });
      await vi.waitFor(async () => {
        await settle();
        expect(root().querySelector('.name-missed')?.textContent).toContain('ZZ-rent');
      });

      expect(editor()!.querySelector('[role="alert"]')).toBeNull();
    });

    it('leaves the form of another name open when a save ends', async () => {
      await create('en', own);
      await openEditor('label', 'ZZ-rent');
      const patch = await save('ЗЗ');
      await openEditor('category', 'ZZ-Car');

      patch.flush({ name: 'ZZ-rent', nameUk: 'ЗЗ' });
      await flushNames(own);

      expect(editorField().value).toBe('ЗЗ-авто');
    });

    it('reads the list again when the answer to a save is lost', async () => {
      await create('en', own);
      await openEditor('label', 'ZZ-rent');

      (await save('ЗЗ')).error(new ProgressEvent('error'));
      await flushNames(own);

      expect(editor()!.querySelector('[role="alert"]')).not.toBeNull();
    });

    it('is never open together with the icon picker', async () => {
      await create('en', own);
      await openEditor('category', 'ZZ-Car');
      pickButton('ZZ-Car')!.click();
      await settle();
      expect(editor()).toBeNull();
      expect(options().length).toBeGreaterThan(0);

      await openEditor('category', 'ZZ-Car');
      expect(options()).toHaveLength(0);
      expect(editor()).not.toBeNull();
    });

    it('speaks only Ukrainian in the Ukrainian view, the open form included', async () => {
      await create('uk', own);
      await openEditor('label', 'ZZ-rent');

      expectNoEnglish(root(), ['ZZ-rent']);
    });
  });

  const twoOwn: Names = { ...NAMES, categories: [aCategory('ZZ-Car'), aCategory('ZZ-Trip')] };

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

    await flushNames({
      ...NAMES,
      categories: [aCategory('ZZ-Car', 'custom', 'paw'), aCategory('ZZ-Trip')],
    });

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
    await create('en', withIcon('bus'));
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

    await flushNames({ ...NAMES, labels: [aLabel('ZZ-new')] });

    expect(root().querySelector('.chip')?.textContent.trim()).toBe('ZZ-new');
  });
});
