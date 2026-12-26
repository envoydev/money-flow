import { inject } from '@angular/core';
import { type RedirectFunction, Router, type Routes } from '@angular/router';

import { sessionKnownGuard, signedInGuard, signedOutGuard } from './core/auth/auth-guard';
import { titleKey } from './core/i18n/titles.messages';

/** An old address opens its new one with the same query values. */
function movedTo(path: (params: Record<string, string>) => string): RedirectFunction {
  return ({ params, queryParams }) => inject(Router).createUrlTree([path(params)], { queryParams });
}

export const routes: Routes = [
  {
    path: 'login',
    title: titleKey('login'),
    canActivate: [signedOutGuard],
    loadComponent: () => import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'forgot-password',
    title: titleKey('forgot'),
    canActivate: [sessionKnownGuard],
    loadComponent: () => import('./features/login/forgot-page').then((m) => m.ForgotPage),
  },
  {
    path: 'reset-password',
    title: titleKey('reset'),
    canActivate: [sessionKnownGuard],
    loadComponent: () => import('./features/login/reset-page').then((m) => m.ResetPage),
  },
  {
    path: 'confirm-email',
    title: titleKey('confirmEmail'),
    canActivate: [signedInGuard],
    loadComponent: () =>
      import('./features/settings/confirm-email-page').then((m) => m.ConfirmEmailPage),
  },
  {
    path: '',
    pathMatch: 'full',
    canActivate: [signedInGuard],
    title: titleKey('home'),
    loadComponent: () => import('./features/home/home-page').then((m) => m.HomePage),
  },
  {
    path: 'transactions',
    canActivate: [signedInGuard],
    title: titleKey('transactions'),
    loadComponent: () =>
      import('./features/transactions/transactions-page').then((m) => m.TransactionsPage),
  },
  {
    path: 'transactions/:id',
    canActivate: [signedInGuard],
    title: titleKey('record'),
    loadComponent: () =>
      import('./features/transaction/transaction-page').then((m) => m.TransactionPage),
  },
  {
    path: 'add',
    canActivate: [signedInGuard],
    title: titleKey('add'),
    loadComponent: () => import('./features/add/add-page').then((m) => m.AddPage),
  },
  {
    path: 'budget',
    canActivate: [signedInGuard],
    title: titleKey('budget'),
    loadComponent: () => import('./features/budget/budget-page').then((m) => m.BudgetPage),
  },
  {
    path: 'bills',
    canActivate: [signedInGuard],
    title: titleKey('bills'),
    loadComponent: () => import('./features/bills/bills-page').then((m) => m.BillsPage),
  },
  {
    path: 'accounts',
    canActivate: [signedInGuard],
    title: titleKey('accounts'),
    loadComponent: () => import('./features/accounts/accounts-page').then((m) => m.AccountsPage),
  },
  {
    path: 'savings',
    canActivate: [signedInGuard],
    title: titleKey('savings'),
    loadComponent: () => import('./features/savings/savings-page').then((m) => m.SavingsPage),
  },
  {
    path: 'reports',
    canActivate: [signedInGuard],
    title: titleKey('reports'),
    loadComponent: () => import('./features/reports/reports-page').then((m) => m.ReportsPage),
  },
  {
    path: 'settings',
    canActivate: [signedInGuard],
    title: titleKey('settings'),
    loadComponent: () => import('./features/settings/settings-page').then((m) => m.SettingsPage),
  },
  {
    path: 'settings/workbook',
    canActivate: [signedInGuard],
    title: titleKey('workbook'),
    loadComponent: () => import('./features/settings/workbook-page').then((m) => m.WorkbookPage),
  },
  {
    path: 'settings/cells',
    canActivate: [signedInGuard],
    title: titleKey('cells'),
    loadComponent: () => import('./features/settings/cells-page').then((m) => m.CellsPage),
  },
  {
    path: 'settings/categories',
    canActivate: [signedInGuard],
    title: titleKey('categories'),
    loadComponent: () =>
      import('./features/settings/categories-page').then((m) => m.CategoriesPage),
  },
  {
    path: 'block/:name',
    redirectTo: ({ params, queryParams }) =>
      inject(Router).createUrlTree(['/transactions'], {
        queryParams: { category: params['name'], ...queryParams },
      }),
  },
  { path: 'expected', redirectTo: movedTo(() => '/bills') },
  { path: 'history', redirectTo: movedTo(() => '/transactions') },
  { path: 'records/new', redirectTo: movedTo(() => '/add') },
  { path: 'records/:id', redirectTo: movedTo(({ id }) => `/transactions/${id}`) },
  { path: 'check', redirectTo: movedTo(() => '/settings/workbook') },
  { path: 'unsettled', redirectTo: movedTo(() => '/settings/cells') },
  { path: 'year', redirectTo: movedTo(() => '/reports') },
  { path: 'storages', redirectTo: movedTo(() => '/accounts') },
  { path: 'categories', redirectTo: movedTo(() => '/settings/categories') },
  { path: '**', redirectTo: '' },
];
