import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { expectNoEnglish } from '../../../testing/no-english';
import type { Names } from '../../core/api/api-types';
import { I18n } from '../../core/i18n/i18n';
import { NamesPage } from './names-page';

const NAMES: Names = { blocks: ['daily', 'ZZ-Car'], labels: ['ZZ-fuel'] };

describe('NamesPage', () => {
  let fixture: ComponentFixture<NamesPage>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const field = (kind: string): HTMLInputElement => root().querySelector(`#new-${kind}`)!;
  const status = (kind: string): string =>
    field(kind).closest('form')?.querySelector('[role="status"]')?.textContent.trim() ?? '';
  const alert = (kind: string): string =>
    field(kind).closest('form')?.querySelector('[role="alert"]')?.textContent.trim() ?? '';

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

  async function create(lang: 'en' | 'uk' = 'en'): Promise<void> {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    TestBed.inject(I18n).setLang(lang);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(NamesPage);
    fixture.detectChanges();
    await flushNames();
  }

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('lists the categories as links to their pages and the labels as chips', async () => {
    await create();

    const links = [...root().querySelectorAll<HTMLAnchorElement>('.category-card a')];
    expect(links.map((a) => a.textContent.trim())).toEqual(['Daily', 'ZZ-Car']);
    expect(links[1]?.getAttribute('href')).toBe('/block/ZZ-Car');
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

  it('speaks only Ukrainian in uk mode', async () => {
    await create('uk');
    await add('label', '');

    expect(root().textContent).toContain('Щоденні');
    expectNoEnglish(root(), ['ZZ-Car', 'ZZ-fuel']);
  });
});
