import {
  type ApplicationConfig,
  DOCUMENT,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { DatabaseService } from './core/db/database';
import { DB_LOCK, WebDbLock } from './core/db/db-lock';
import { HANDLE_STORE, IndexedDbHandleStore } from './core/db/handle-store';
import { browserSqliteLoader, SQLITE_LOADER } from './core/db/sqlite-loader';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    { provide: SQLITE_LOADER, useValue: browserSqliteLoader },
    { provide: HANDLE_STORE, useFactory: () => new IndexedDbHandleStore() },
    {
      provide: DB_LOCK,
      useFactory: () => new WebDbLock(inject(DOCUMENT).defaultView?.navigator.locks),
    },
    provideAppInitializer(() => {
      void inject(DatabaseService).init();
    }),
  ],
};
