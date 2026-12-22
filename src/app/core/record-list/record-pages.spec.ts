import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aRecord } from '../../../testing/api-fixtures';
import { I18n } from '../i18n/i18n';
import { injectRecordPages, type RecordPages } from './record-pages';

describe('injectRecordPages', () => {
  let http: HttpTestingController;
  let pages: RecordPages;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    pages = TestBed.runInInjectionContext(() => injectRecordPages(() => ({})));
    await vi.waitFor(() => {
      TestBed.tick();
      http
        .expectOne((req) => req.url === '/api/records')
        .flush({ items: [aRecord()], nextCursor: '9' });
    });
    await vi.waitFor(() => expect(pages.loaded()).toBe(true));
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  async function failMore(): Promise<void> {
    const more = pages.showMore();
    http
      .expectOne((req) => req.url === '/api/records' && req.params.get('cursor') === '9')
      .flush(
        { error: { code: 'internal', message: 'server words' } },
        { status: 500, statusText: 'Server Error' },
      );
    await more;
  }

  it('shows the code text of a failed More page, not the server words', async () => {
    await failMore();

    expect(pages.moreError()).toBe('Something went wrong on the server. Try again later.');
  });

  it('asks for the first page again on reload', async () => {
    pages.reload();
    TestBed.tick();

    const request = await vi.waitFor(() => http.expectOne((req) => req.url === '/api/records'));
    expect(request.request.params.has('cursor')).toBe(false);
    request.flush({ items: [], nextCursor: null });
  });

  it('is loading while the first page is read again', async () => {
    expect(pages.isLoading()).toBe(false);

    pages.reload();
    expect(pages.isLoading()).toBe(true);
    TestBed.tick();
    http.expectOne((req) => req.url === '/api/records').flush({ items: [], nextCursor: null });

    await vi.waitFor(() => expect(pages.isLoading()).toBe(false));
  });

  it('leaves a More page asked for before a new read out of the new list', async () => {
    const more = pages.showMore();
    const late = http.expectOne((req) => req.params.get('cursor') === '9');

    pages.reload();
    TestBed.tick();
    http
      .expectOne((req) => req.url === '/api/records' && !req.params.has('cursor'))
      .flush({ items: [aRecord({ id: 7 })], nextCursor: null });
    await vi.waitFor(() => expect(pages.records().map((record) => record.id)).toEqual([7]));
    late.flush({ items: [aRecord({ id: 8 })], nextCursor: null });
    await more;

    expect(pages.records().map((record) => record.id)).toEqual([7]);
  });

  it('shows the failed More page in Ukrainian', async () => {
    await failMore();
    TestBed.inject(I18n).setLang('uk');

    expect(pages.moreError()).toBe('На сервері сталася помилка. Спробуйте пізніше.');
  });
});
