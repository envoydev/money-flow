import type { Routes } from '@angular/router';

import { signedInGuard, signedOutGuard } from './core/auth/auth-guard';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Log in - money-flow',
    canActivate: [signedOutGuard],
    loadComponent: () => import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    path: '',
    pathMatch: 'full',
    canActivate: [signedInGuard],
    title: 'Period - money-flow',
    loadComponent: () => import('./features/period/period-page').then((m) => m.PeriodPage),
  },
  {
    path: 'block/:name',
    canActivate: [signedInGuard],
    title: 'Block - money-flow',
    loadComponent: () => import('./features/block/block-page').then((m) => m.BlockPage),
  },
  {
    path: 'expected',
    canActivate: [signedInGuard],
    title: 'Expected - money-flow',
    loadComponent: () => import('./features/expected/expected-page').then((m) => m.ExpectedPage),
  },
  {
    path: 'history',
    canActivate: [signedInGuard],
    title: 'History - money-flow',
    loadComponent: () => import('./features/history/history-page').then((m) => m.HistoryPage),
  },
  {
    path: 'records/new',
    canActivate: [signedInGuard],
    title: 'Add a record - money-flow',
    loadComponent: () => import('./features/record/record-page').then((m) => m.RecordPage),
  },
  {
    path: 'records/:id',
    canActivate: [signedInGuard],
    title: 'Record - money-flow',
    loadComponent: () => import('./features/record/record-page').then((m) => m.RecordPage),
  },
  {
    path: 'check',
    canActivate: [signedInGuard],
    title: 'Workbook check - money-flow',
    loadComponent: () => import('./features/check/check-page').then((m) => m.CheckPage),
  },
  {
    path: 'unsettled',
    canActivate: [signedInGuard],
    title: 'Cells to settle - money-flow',
    loadComponent: () => import('./features/check/unsettled-page').then((m) => m.UnsettledPage),
  },
  {
    path: 'year',
    canActivate: [signedInGuard],
    title: 'Year - money-flow',
    loadComponent: () => import('./features/year/year-page').then((m) => m.YearPage),
  },
  {
    path: 'storages',
    canActivate: [signedInGuard],
    title: 'Storages - money-flow',
    loadComponent: () => import('./features/storages/storages-page').then((m) => m.StoragesPage),
  },
  {
    path: 'settings',
    canActivate: [signedInGuard],
    title: 'Settings - money-flow',
    loadComponent: () => import('./features/settings/settings-page').then((m) => m.SettingsPage),
  },
  { path: '**', redirectTo: '' },
];
