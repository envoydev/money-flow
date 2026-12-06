import type { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    title: 'money-flow',
    loadComponent: () => import('./features/database/database-page').then((m) => m.DatabasePage),
  },
  { path: '**', redirectTo: '' },
];
