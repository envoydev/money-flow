import type { Routes } from '@angular/router';

import { signedInGuard, signedOutGuard } from './core/auth/auth-guard';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in - money-flow',
    canActivate: [signedOutGuard],
    loadComponent: () => import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    path: '',
    pathMatch: 'full',
    title: 'money-flow',
    canActivate: [signedInGuard],
    loadComponent: () => import('./features/records/records-page').then((m) => m.RecordsPage),
  },
  { path: '**', redirectTo: '' },
];
