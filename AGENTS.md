# MoneyFlow

## What this project is

A personal money tracker for one household. The Angular single-page app keeps its data in a SQLite database file on the user's own disk: SQLite runs in the browser as WASM, and the file is opened and saved through the File System Access API. `tools/sheets` is a separate Python tool set that reads the household's old budget workbooks and proposes the ledger schema in `docs/db/schema.sql`.

## Stack

- Angular 22.3 (zoneless, OnPush by default), TypeScript 6.0, `@sqlite.org/sqlite-wasm` 3.54.1-build1 (pinned exactly: re-check the app in Chrome after any bump).
- Tests: Vitest 5.1 through `@angular/build:unit-test`, jsdom 31.
- Tools: Python 3.12 with openpyxl 3.1.5, stdlib `unittest`.

## Setup

- npm 11.20 (`packageManager` in package.json); `npm install`.
- Python: `python3 -m venv tools/sheets/.venv && tools/sheets/.venv/bin/pip install -r tools/sheets/requirements.txt`.
- The browser app needs Chrome or Edge (the File System Access API).

## Commands

- Run: `npm start` (http://localhost:4200).
- Build: `npx ng build`.
- Tests, full: `npx ng test --watch=false`. Scoped: `npx ng test --watch=false --include src/app/core/db/database.spec.ts`.
- Types: `npx tsc -p tsconfig.app.json --noEmit` and `npx tsc -p tsconfig.spec.json --noEmit`.
- Format check: `npx prettier --check src` (Prettier owns formatting; no ESLint is configured).
- Sheets tests, full: `tools/sheets/.venv/bin/python -m unittest discover -s tools/sheets/tests -t .`. Scoped: `tools/sheets/.venv/bin/python -m unittest tools.sheets.tests.test_reconcile`.
- Sheets pipeline: `tools/sheets/.venv/bin/python -m tools.sheets.extract`, then `-m tools.sheets.reconcile`, `-m tools.sheets.money_check`, `-m tools.sheets.privacy_check`.

## Key files

- `src/app/core/db/database.ts` - `DatabaseService`, the one owner of the open database: its `DbState` union, the lock, open, save-on-change and the save queue.
- `src/app/core/db/db-file.ts` - the File System Access seam: pickers, permission, the lazy `read()`, the remembered handle.
- `src/app/core/db/migrations.ts` - `MIGRATIONS`, ordered by `PRAGMA user_version`; version 1 creates `app_meta`, the marker that tells this app's files from foreign ones.
- `src/testing/sqlite-test-loader.ts` - loads sqlite-wasm in Node for specs.
- `docs/db/schema.sql` - the proposed multi-user ledger schema; `docs/db/schema.md` maps the sheets onto it.

## Key patterns

- Open order: take the Web Lock, then read the file bytes, then migrate. Reading before the lock lets a second tab open stale data.
- Remember a file handle only after the file opened; forget it when its file is gone.
- A database without `app_meta` at version 1 or later is foreign: refuse it, never migrate into it.
- Data changes go through `DatabaseService.run`, which saves the whole file after each change.

## Private data

- `docs/sheets/` (the workbooks) and `docs/analysis/` (everything the tools extract, including `block-labels.json`) are git-ignored personal finance data. Never print their cell values or labels, and never copy them into a tracked file.
- Run `-m tools.sheets.privacy_check` before a commit that touches `tools/` or `docs/db/`; it must report 0 private labels.

## Testing approach

- Specs run in jsdom with the real sqlite-wasm through `SQLITE_LOADER`; `DbFile` and `DB_LOCK` are faked.
- No E2E runner: the native pickers, the permission prompt after a reload and the two-tab lock are checked by hand in Chrome.
- `tools/sheets` tests build synthetic workbooks with `ZZ-` labels in `tests/fixtures.py`; they never read `docs/sheets`.
