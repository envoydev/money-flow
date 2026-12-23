import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, TitleStrategy } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { I18n } from './i18n';
import { I18nTitleStrategy } from './title-strategy';
import { titleKey } from './titles.messages';

@Component({ template: '' })
class Blank {}

describe('I18nTitleStrategy', () => {
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'history', title: titleKey('transactions'), component: Blank },
          { path: 'untitled', component: Blank },
        ]),
        { provide: TitleStrategy, useClass: I18nTitleStrategy },
      ],
    });
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => localStorage.clear());

  it('titles a route in English with the app name', async () => {
    await harness.navigateByUrl('/history');
    TestBed.tick();

    expect(document.title).toBe('Transactions - Money Flow');
  });

  it('retitles in Ukrainian on a language switch, with no navigation', async () => {
    await harness.navigateByUrl('/history');
    TestBed.inject(I18n).setLang('uk');
    TestBed.tick();

    expect(document.title).toBe('Операції - Money Flow');
  });

  it('names only the app on a route with no title', async () => {
    await harness.navigateByUrl('/untitled');
    TestBed.tick();

    expect(document.title).toBe('Money Flow');
  });
});
