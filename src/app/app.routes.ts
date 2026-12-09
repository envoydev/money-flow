import type { Routes } from '@angular/router';

import { signedInGuard, signedOutGuard } from './core/auth/auth-guard';
import { titleKey } from './core/i18n/titles.messages';

export const routes: Routes = [
  {
    path: 'login',
    title: titleKey('login'),
    canActivate: [signedOutGuard],
    loadComponent: () => import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    path: '',
    pathMatch: 'full',
    canActivate: [signedInGuard],
    title: titleKey('period'),
    loadComponent: () => import('./features/period/period-page').then((m) => m.PeriodPage),
  },
  {
    path: 'block/:name',
    canActivate: [signedInGuard],
    title: titleKey('category'),
    loadComponent: () => import('./features/block/block-page').then((m) => m.BlockPage),
  },
  {
    path: 'expected',
    canActivate: [signedInGuard],
    title: titleKey('expected'),
    loadComponent: () => import('./features/expected/expected-page').then((m) => m.ExpectedPage),
  },
  {
    path: 'history',
    canActivate: [signedInGuard],
    title: titleKey('history'),
    loadComponent: () => import('./features/history/history-page').then((m) => m.HistoryPage),
  },
  {
    path: 'records/new',
    canActivate: [signedInGuard],
    title: titleKey('add'),
    loadComponent: () => import('./features/record/record-page').then((m) => m.RecordPage),
  },
  {
    path: 'records/:id',
    canActivate: [signedInGuard],
    title: titleKey('record'),
    loadComponent: () => import('./features/record/record-page').then((m) => m.RecordPage),
  },
  {
    path: 'check',
    canActivate: [signedInGuard],
    title: titleKey('check'),
    loadComponent: () => import('./features/check/check-page').then((m) => m.CheckPage),
  },
  {
    path: 'unsettled',
    canActivate: [signedInGuard],
    title: titleKey('unsettled'),
    loadComponent: () => import('./features/check/unsettled-page').then((m) => m.UnsettledPage),
  },
  {
    path: 'year',
    canActivate: [signedInGuard],
    title: titleKey('year'),
    loadComponent: () => import('./features/year/year-page').then((m) => m.YearPage),
  },
  {
    path: 'storages',
    canActivate: [signedInGuard],
    title: titleKey('storages'),
    loadComponent: () => import('./features/storages/storages-page').then((m) => m.StoragesPage),
  },
  {
    path: 'settings',
    canActivate: [signedInGuard],
    title: titleKey('settings'),
    loadComponent: () => import('./features/settings/settings-page').then((m) => m.SettingsPage),
  },
  {
    path: 'budget',
    canActivate: [signedInGuard],
    title: titleKey('budget'),
    loadComponent: () => import('./features/budget/budget-page').then((m) => m.BudgetPage),
  },
  {
    path: 'categories',
    canActivate: [signedInGuard],
    title: titleKey('categories'),
    loadComponent: () => import('./features/names/names-page').then((m) => m.NamesPage),
  },
  { path: '**', redirectTo: '' },
];
