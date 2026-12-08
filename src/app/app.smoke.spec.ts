import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatToolbarHarness } from '@angular/material/toolbar/testing';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { CURRENCIES } from '../testing/api-fixtures';
import { App } from './app';
import { appConfig } from './app.config';

describe('App smoke (real appConfig with Material)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('boots signed in and renders the Material toolbar, nav buttons and Log out', async () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(App);
    void TestBed.inject(Router).navigateByUrl('/storages');
    (await vi.waitFor(() => http.expectOne('/api/auth/me'))).flush({
      user: { id: 1, username: 'ada', name: 'Ada Lovelace' },
    });
    (await vi.waitFor(() => http.expectOne('/api/currencies'))).flush({ items: CURRENCIES });
    (await vi.waitFor(() => http.expectOne('/api/storages'))).flush({ items: [] });
    await fixture.whenStable();

    const loader = TestbedHarnessEnvironment.loader(fixture);
    expect(await loader.getHarness(MatToolbarHarness)).toBeTruthy();
    expect(await loader.getHarness(MatButtonHarness.with({ text: 'Log out' }))).toBeTruthy();
    const nav = await Promise.all(
      [
        'Period',
        'Income',
        'Expected',
        'History',
        'Add',
        'Check',
        'Year',
        'Storages',
        'Settings',
      ].map((text) => loader.getHarness(MatButtonHarness.with({ ancestor: 'nav.main-nav', text }))),
    );
    expect(nav).toHaveLength(9);
  });
});
