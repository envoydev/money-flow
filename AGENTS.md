# MoneyFlow

## What this project is

A personal money tracker for one household (at most 2 users). The Angular single-page app talks only to a Node HTTPS API in `server/`; the API keeps the data in one PostgreSQL database, `money_flow`, in a Docker container on the home Mac. The earlier local-file mode (SQLite in the browser) is removed. `tools/sheets` is a separate Python tool set that reads the household's old budget workbooks and proposes the ledger schema in `docs/db/schema.sql`.

## Stack

- Web: Angular 22.3 (zoneless, OnPush, Signal Forms, `httpResource`), TypeScript 6.0. Tests: Vitest 5.1 through `@angular/build:unit-test`, jsdom 31.
- Server: Node 26 running TypeScript directly (type stripping, no build step), Fastify 5, `pg` 8, Vitest 5.1. All server dependencies are pinned exactly in `server/package.json`.
- Database: PostgreSQL 18 (image pinned by digest in `compose.db.yaml`).
- Tools: Python 3.12 with openpyxl 3.1.5, stdlib `unittest`.

## Setup

- npm 11.20 (`packageManager` in package.json): `npm install` at the root and `npm --prefix server install`.
- Node 26 or later (`engines` in `server/package.json`).
- Docker Desktop for the home stack and for the server tests.
- Deployment secrets: `bash docker/make-secrets.sh`, then `bash docker/make-certs.sh` - both write only git-ignored files under `secrets/` (`database.env` for the database project, `app.env` and `tls/` for the app project; `MONEY_FLOW_SECRETS` moves them).
- Server tests need the test container `money-flow-pg-test` on `127.0.0.1:55432` and a git-ignored `server/.env.test` with `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE=money_flow_test`.
- Python: `python3 -m venv tools/sheets/.venv && tools/sheets/.venv/bin/pip install -r tools/sheets/requirements.txt`.

## Commands

- Home stack, two Compose projects: `docker volume create home-postgres-data` (once), `docker compose -f compose.db.yaml up -d --wait` (the database, kept running), then `docker compose up -d --build` (the app only); health: `curl --cacert secrets/tls/ca.crt https://localhost:8443/api/health`.
- Import the old sheets for one user (run `-m tools.sheets.reconcile` first): `docker compose run --rm -v "$PWD/docs/analysis:/import" money-flow npm run sheets:import -- <username> /import [--dry-run]`. Against the test database, from the root: `node --env-file=server/.env.test server/src/cli/sheets-import.ts <username> docs/analysis [--dry-run]`.
- Check an import record by record (read-only; counts on stdout, the itemized list in `docs/analysis/migration-check.md`): `npm --prefix server run sheets:check -- <username> docs/analysis`, or against the test database `node --env-file=server/.env.test server/src/cli/sheets-check.ts <username> docs/analysis`; exit 0 only when every record, balance, flag and category and label total matches.
- First user: `MONEY_FLOW_SEED_USERNAME=<username> bash docker/make-secrets.sh` writes `secrets/seed.env`; the app's first start on an empty users table creates that user and imports `docs/analysis` (README 'The first start'). Any other user: `docker compose exec -it money-flow npm run user:add -- <username>` (prompts for the password).
- Web dev server: `npm start` (http://localhost:4200; `src/proxy.conf.json` sends `/api` to https://localhost:8443).
- Web build: `npx ng build`. Web tests, full: `npx ng test --watch=false`. Scoped: `npx ng test --watch=false --include src/app/features/records/records-page.spec.ts`.
- Web types: `npx tsc -p tsconfig.app.json --noEmit` and `npx tsc -p tsconfig.spec.json --noEmit`.
- Server tests, full: `npm --prefix server test`. Scoped: `npm --prefix server test -- src/records/routes.spec.ts`. Types: `npm --prefix server run typecheck`.
- Server migrations alone: `npm --prefix server run migrate` (the server also migrates at start).
- Format check: `npx prettier --check src server AGENTS.md README.md docs/db/schema.md` (Prettier owns formatting; no ESLint is configured).
- Sheets tests, full: `tools/sheets/.venv/bin/python -m unittest discover -s tools/sheets/tests -t .`. Scoped: `tools/sheets/.venv/bin/python -m unittest tools.sheets.tests.test_reconcile`.
- Sheets pipeline: `tools/sheets/.venv/bin/python -m tools.sheets.extract`, then `-m tools.sheets.reconcile`, `-m tools.sheets.money_check`, `-m tools.sheets.privacy_check`.

## Key files

- `server/src/main.ts` - the entry point: config, pool, migrate under the advisory lock, then HTTPS listen; SIGTERM stops it.
- `server/src/app.ts` - `buildApp`: the auth, currencies, records, storages, moves, totals, periods, workbook, names and budget plugins, `/api/health` and the static SPA serving.
- `server/src/http/base.ts` - `createBaseApp`: the error envelope, JSON-only 16 KiB bodies, no Ajv coercion or stripping, security headers, log redaction.
- `server/src/auth/` - scrypt password hashes, sessions (only SHA-256 token hashes are stored), the guard decorator and the XSRF check.
- `server/src/records/` - the records repository (keyset paging, every query scoped to the session's user) and its routes.
- `server/src/names/` - categories and labels, one per user in any case (`ensureCategories`, `ensureTags`, `POST /api/categories`, `POST /api/labels`); `server/src/budget/` - the month budget: plans per category, month and currency, and what was spent in the month's period (`GET /api/budget`, `PUT /api/budget/plans`).
- `server/src/storages/`, `server/src/moves/`, `server/src/totals/` - storages with balances computed from records (rename, archive, and delete while no record names one), moves (two `transfer` legs in one transaction) and per-month totals per currency; `server/src/http/validation.ts` holds the shared day, amount and PostgreSQL-error helpers.
- `server/src/sheets-import/` and `server/src/cli/sheets-import.ts` - reads the tools/sheets extraction (`extraction.ts`, amounts by string math) and loads it for one user in one transaction (`repository.ts`), replacing only rows linked to a source cell; `check.ts` and `cli/sheets-check.ts` compare an import with the extraction; `server/src/seed/seed.ts` runs both for the first user at start. A many-item daily or mandatory row whose items add up is split into one record per item (`tools/sheets/split_items.py`).
- `server/migrations/` - the live schema, ordered SQL with a down file each: 0001 ledger, 0002 auth, 0003 currencies, 0004 storages, 0005 storage archive, 0006 source cell items, 0007 sheet periods (`period_for`), 0008 workbook check (total verdicts and unsettled cells), 0009 case-insensitive names, 0010 category plans, 0011 whether a record counts in the totals.
- `src/app/core/api/` - the API types and `toApiProblem`; `src/app/core/auth/` - session state, guards and the 401 interceptor.
- `src/app/core/i18n/` - the `translations({ en, uk })` tables and the `I18n` service (the language signal, kept in localStorage `money-flow.lang`, and `<html lang>`); `I18nTitleStrategy` translates the page titles. Each feature keeps its texts in a `*.messages.ts`; the shared ones are in `src/app/core/core.messages.ts`.
- `src/styles.scss` - the Material theme (palette in `src/app/theme/_palette.scss`), the design tokens (`--space-*`, `--color-*`) and the shared CSS classes (card, summary-card, section-header, data-table, icon-circle, danger); `src/app/core/theme/` - the light, dark or system theme, kept in `money-flow.theme`.
- `src/app/features/budget/` - the month budget page (`/budget`); `src/app/features/names/` - create categories and labels (`/categories`).
- `compose.db.yaml` (PostgreSQL only, owns the volume and the internal network `money-flow-db`), `compose.yaml` (the app only, joins that network), `Dockerfile`, `docker/` - the home stack. `docker/postgres/entrypoint.sh` exports the superuser password from the `database_env` secret before the image's entrypoint.

## Key patterns

- Angular never talks to PostgreSQL; every read and write goes through the API under `/api`.
- Every records statement carries `user_id` from the session, never from input; another user's record answers 404, the same as a missing one.
- A schema change is a new numbered migration with a down file; never edit an applied one.
- A refusal carries a stable `reason` (and number-only `params`) beside `code` and `message` (`server/src/http/errors.ts:Reason`); the web shows its own text for each reason, so never show the server's `message`.
- Money is an integer count of minor units (`amount_minor`, BIGINT); parse and format it with string math, never floats.
- XSRF uses Angular's default names, the `XSRF-TOKEN` cookie and the `X-XSRF-TOKEN` header; leave HttpClient's XSRF defaults on.
- Every UI text is in a `translations({ en, uk })` table, read through `inject(I18n).text(TABLE)`; the `uk` table must have the same keys (the compiler checks it). Never put English text straight into a template.
- A one-column page grid sets `grid-template-columns: minmax(0, 1fr)`, so a wide table scrolls in its own box and does not widen the page on a phone.

## Private data

- `docs/sheets/` (the workbooks) and `docs/analysis/` (everything the tools extract, including `block-labels.json`) are git-ignored personal finance data. Never print their cell values or labels, and never copy them into a tracked file.
- `secrets/` (database passwords, the home CA key, the server key) and `server/.env*` are git-ignored; check them for presence only, never print a value.
- Run `-m tools.sheets.privacy_check` before a commit that touches `tools/` or `docs/db/`; it must report 0 private labels.

## Testing approach

- Server specs run against a real PostgreSQL: the global setup drops and re-creates `money_flow_test` and refuses any database not named `*_test` on localhost port 55432. Route specs use Fastify `inject`.
- Web specs run in jsdom with `HttpTestingController`; no Router or service mocks for the guards.
- A Ukrainian spec checks the rendered view with `expectNoEnglish` from `src/testing/no-english.ts`.
- No E2E runner: login, add, delete and the layout at 375px and 1280px are checked by hand in Chrome against a running server.
- `tools/sheets` tests build synthetic workbooks with `ZZ-` labels in `tests/fixtures.py`; they never read `docs/sheets`.
