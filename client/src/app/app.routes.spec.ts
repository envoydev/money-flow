import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { routes } from './app.routes';

describe('route table', () => {
  let router: Router;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    router = TestBed.inject(Router);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function open(url: string): Promise<string> {
    const navigation = router.navigateByUrl(url);
    (await vi.waitFor(() => http.expectOne('/api/auth/me'))).flush({
      user: { id: 1, username: 'ada', name: 'Ada Lovelace' },
    });
    await navigation;
    return router.url;
  }

  it.each([
    ['/expected?period=2026-11-16', '/bills?period=2026-11-16'],
    ['/history?category=daily&period=2026-11-16', '/transactions?category=daily&period=2026-11-16'],
    [
      '/records/new?cell=7&period=2026-11-16&block=daily',
      '/add?cell=7&period=2026-11-16&block=daily',
    ],
    ['/block/daily?period=2026-11-16', '/transactions?category=daily&period=2026-11-16'],
    ['/block/-', '/transactions?category=-'],
    ['/records/42', '/transactions/42'],
    ['/check?period=2026-11-16', '/settings/workbook?period=2026-11-16'],
    ['/unsettled', '/settings/cells'],
    ['/year?year=2025', '/reports?year=2025'],
    ['/storages', '/accounts'],
    ['/categories', '/settings/categories'],
  ])('sends the old address %s to %s', async (oldUrl, newUrl) => {
    expect(await open(oldUrl)).toBe(newUrl);
  });

  it.each([
    '/',
    '/transactions',
    '/transactions/42',
    '/add',
    '/budget',
    '/bills',
    '/accounts',
    '/savings',
    '/reports',
    '/settings',
    '/settings/workbook',
    '/settings/cells',
    '/settings/categories',
  ])('keeps the address %s', async (url) => {
    expect(await open(url)).toBe(url);
  });
});
