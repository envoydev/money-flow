# Money Flow

## What this project is

A personal money tracker for one household (at most 2 users). The Angular single-page app talks only to a Node HTTPS API in `server/`; the API keeps the data in one PostgreSQL database, `money_flow`, in a Docker container on the home Mac. The earlier local-file mode (SQLite in the browser) is removed. `tools/sheets` is a separate Python tool set that reads the household's old budget workbooks and extracts their records for the import.

## Stack

- Web: Angular 22.3 (zoneless, OnPush, Signal Forms, `httpResource`), TypeScript 6.0. Tests: Vitest 5.1 through `@angular/build:unit-test`, jsdom 31.
- Server: Node 26 running TypeScript directly (type stripping, no build step), Fastify 5, `pg` 8, Vitest 5.1. All server dependencies are pinned exactly in `server/package.json`.
- Database: PostgreSQL 18 (image pinned by digest in `compose.db.yaml`).
- Tools: Python 3.12 with openpyxl 3.1.5, stdlib `unittest`.

## Setup

- npm 11.20 (`packageManager` in package.json): `npm install` at the root and `npm --prefix server install`.
- Node 26 or later (`engines` in `server/package.json`).
- Docker Desktop for the home stack and for the server tests.
- Deployment secrets: `bash docker/make-secrets.sh`, then `bash docker/make-certs.sh` - the first adds the missing `PG_*` keys to the git-ignored `.alfred/.secrets` (`MONEY_FLOW_SECRETS_FILE` moves it), the second writes `private/secrets/tls/` (`MONEY_FLOW_SECRETS` moves its parent folder).
- Server tests need the test container `money-flow-pg-test` on `127.0.0.1:55432` and a git-ignored `private/.env.test` with `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE=money_flow_test`.
- Python: `python3 -m venv tools/sheets/.venv && tools/sheets/.venv/bin/pip install -r tools/sheets/requirements.txt`.

## Commands

- Home stack, two Compose projects: `docker volume create home-postgres-data` (once), `docker compose -f compose.db.yaml up -d --wait` (the database, kept running), then `docker compose up -d --build` (the app only); health: `curl --cacert private/secrets/tls/ca.crt https://localhost:8443/api/health`.
- Import the old sheets for one user (run `-m tools.sheets.reconcile` first): `docker compose run --rm -v "$PWD/private/analysis:/import" money-flow npm run sheets:import -- <username> /import [--dry-run] [--accept-lost] [--keep-both]`. It saves nothing and exits 1 when the loaded rows differ from the extraction, when a mark would be lost (unless `--accept-lost`), or when a record added in the app may count twice (unless `--keep-both`). Against the test database, from the root: `node --env-file=private/.env.test server/src/cli/sheets-import.ts <username> private/analysis [--dry-run]`.
- Check an import record by record (read-only; counts on stdout, the itemized list in `private/analysis/migration-check.md`): `docker compose run --rm -v "$PWD/private/analysis:/import" money-flow npm run sheets:check -- <username> /import`, or against the test database `node --env-file=private/.env.test server/src/cli/sheets-check.ts <username> private/analysis`; exit 0 only when every record, balance, flag and category and label total matches.
- Compare the banks with the sheets: `tools/sheets/.venv/bin/python -m tools.bank.compare` reads `private/bank/monobank/`, the PDF statements in `private/bank/ukrsibbank/` when that folder exists (it needs `pdftotext` from poppler: `brew install poppler`), `private/analysis/records.jsonl` and, when it exists, `private/bank/told.json` (the user's answers on payments that only moved: `moved_rows`, `moved_names` and `people`, read by `moves.told`). It writes `missing.md`, `rules.md`, `review.md`, `overview.md` (the banks beside the sheets by year and period), `open-names.md` (the largest sums with no record, where the user's answers are kept) and `to-add.json` in `private/bank/`, and `private/analysis/bank-labels.json`; stdout holds counts only. It exits 1 and writes nothing when the download is not whole, when a statement does not add up to its printed totals, or when too many matches are by chance. `-m tools.bank.verify <folder of the earlier extraction>` proves that two extractions differ only in the bank's labels.
- Add the marked payments of `to-add.json` for one user, each once: `docker compose run --rm -v "$PWD/private/bank:/bank" money-flow npm run bank:add -- <username> /bank/to-add.json [--dry-run] [--keep-both]`.
- Load the Ukrainian texts of notes and balance names for one user: `docker compose run --rm -v "$PWD/private/translations:/texts:ro" money-flow npm run texts:translate -- <username> /texts/<file>.json [--dry-run]`. The file is a list of `{ "original", "uk" }`, where `original` is the stored text byte for byte. It checks the whole file first, deletes nothing, and prints counts only: added, changed, same, and the texts with no translation yet.
- A later update of the sheets runs in this order: `inventory`, `layouts`, `extract`, `tools.bank.compare`, `extract` again (it adds the bank's labels), `reconcile`, then the import. The import gives a known wording with new numbers its Ukrainian text by itself; when it prints `no translation yet` above 0, translate those texts and load them with `texts:translate`.
- First user: `MONEY_FLOW_SEED_USERNAME=<username> bash docker/make-secrets.sh` adds `SEED_USERNAME` and `SEED_PASSWORD` to `.alfred/.secrets`; the app's first start on an empty users table creates that user and imports `private/analysis` (README 'The first start'). Any other user: `docker compose exec -it money-flow npm run user:add -- <username>` (prompts for the password). A new password, which also ends every session of the user: `npm run user:password -- <username>` in the same way.
- Web dev server: `npm start` (http://localhost:4200; `src/proxy.conf.json` sends `/api` to https://localhost:8443).
- Web build: `npx ng build`. Web tests, full: `npx ng test --watch=false`. Scoped: `npx ng test --watch=false --include src/app/features/transactions/transactions-page.spec.ts`.
- Web types: `npx tsc -p tsconfig.app.json --noEmit` and `npx tsc -p tsconfig.spec.json --noEmit`.
- Server tests, full: `npm --prefix server test`. Scoped: `npm --prefix server test -- src/records/routes.spec.ts`. Types: `npm --prefix server run typecheck`. Each run drops and re-creates its database; `MONEY_FLOW_TEST_DATABASE=<name>_test` names another one, so parts of the suite can run at once with `-- --shard=1/4`.
- Server migrations alone: `npm --prefix server run migrate` (the server also migrates at start).
- Daily backup of the home database (macOS, launchd job `local.money-flow.backup`, 13:00): `bash docker/backup.sh --schedule`, `--stop` ends it, no argument takes one now. The dumps and `backup.log` are in `private/secrets/backups/daily/`; it removes only its own dumps older than 30 days.
- Prove that an update lost no data: `docker compose run --rm -v "$PWD/private/secrets/backups:/backups" money-flow npm run data:fingerprint -- --save /backups/<file>` before and `-- --compare /backups/<file>` after; it prints checksums and counts only, and exit 0 means `0 differences`. Its files go in the git-ignored `private/secrets/backups/`.
- Format check: `npx prettier --check src server AGENTS.md README.md docs/db/schema.md` (Prettier owns formatting; no ESLint is configured).
- Sheets tests, full: `tools/sheets/.venv/bin/python -m unittest discover -s tools/sheets/tests -t .`; the bank tools: the same with `-s tools/bank/tests`. Scoped: `tools/sheets/.venv/bin/python -m unittest tools.sheets.tests.test_reconcile`.
- Sheets pipeline: `tools/sheets/.venv/bin/python -m tools.sheets.inventory`, then `-m tools.sheets.layouts`, `-m tools.sheets.extract` (stops when a workbook changed after the inventory, or when a rule file is missing and `--without-rules` is not given), `-m tools.sheets.reconcile`, `-m tools.sheets.money_check`, `-m tools.sheets.privacy_check`.

## Key files

- `server/src/main.ts` - the entry point: config, pool, migrate under the advisory lock, then HTTPS listen; SIGTERM stops it.
- `server/src/app.ts` - `buildApp`: the auth, currencies, records, storages, moves, totals, periods, workbook, names, budget, bills and savings plugins, `/api/health` and the static SPA serving.
- `server/src/http/base.ts` - `createBaseApp`: the error envelope, JSON-only 16 KiB bodies, no Ajv coercion or stripping, security headers, log redaction, and an info line with the `reason` of each refusal; `server/src/http/logged-error.ts` - the only fields of an error that reach a log or a terminal.
- `server/src/auth/` - scrypt password hashes, sessions (only SHA-256 token hashes are stored), the guard decorator and the XSRF check.
- `server/src/records/` - the records repository (keyset paging, every query scoped to the session's user), its filters (`filter.ts`) and its routes; `server/src/bills/` - the period's bills, pay and undo; `server/src/savings/` - savings, pots and their goals. A record from a sheet (`fromSheet`) refuses a new amount, day, note or account.
- `server/src/names/` - categories and labels, one per user in any case (`ensureCategories`, `ensureTags`, `POST /api/categories`, `POST /api/labels`, both with an optional `nameUk`; `PATCH /api/categories` changes the icon or the Ukrainian name, `PATCH /api/labels` the Ukrainian name; `parse-name.ts` checks a name); `server/src/budget/` - the month budget: plans per category, month and currency, and what was spent in the month's period (`GET /api/budget`, `PUT /api/budget/plans`).
- `server/src/storages/`, `server/src/moves/`, `server/src/totals/` - storages with balances computed from records (rename, archive, and delete while no record names one), moves (two `transfer` legs in one transaction) and per-month totals per currency; `server/src/http/validation.ts` holds the shared day, amount and PostgreSQL-error helpers.
- `server/src/sheets-import/` and `server/src/cli/sheets-import.ts` - reads the tools/sheets extraction (`extraction.ts`, amounts by string math) and loads it for one user in one transaction (`repository.ts`), replacing only rows linked to a source cell; `marks.ts` finds a classified or paid record again by its values, not its address, and `doubles.ts` finds a purchase counted twice; `checked-import.ts` saves an import only when it passes; `check.ts` and `cli/sheets-check.ts` compare an import with the extraction; `server/src/seed/seed.ts` runs both for the first user at start. A many-item daily or mandatory row whose items add up is split into one record per item (`tools/sheets/split_items.py`).
- `server/migrations/` - the live schema, ordered SQL with a down file each: 0001 ledger, 0002 auth, 0003 currencies, 0004 storages, 0005 storage archive, 0006 source cell items, 0007 sheet periods (`period_for`), 0008 workbook check (total verdicts and unsettled cells), 0009 case-insensitive names, 0010 category plans, 0011 whether a record counts in the totals, 0012 the day a bill was paid, 0013 savings goals, 0014 category icons, 0015 the kind of a category (`category_kind`), 0016 the Ukrainian names of categories and labels (`name_uk`), 0017 the bank's id of a payment that a record was added from (`bank_ref`), 0018 the mark for money that came back (`came_back`), which never counts, 0019 the Ukrainian texts of notes and balance names (`text_translations`).
- `tools/bank/` - monobank and UKRSIBBANK against the sheets: `download.py` reads and checks the monobank download, `ukrsib.py` reads the UKRSIBBANK statements and checks their totals, `moves.py` pairs the two sides of a transfer between the user's own accounts, and a payment with the same sum that the same person sent back, `match.py` pairs payments with records, `labels.py` learns label rules from the user's own records, `missing.py` finds what no record holds, `overview.py` sums the banks beside the sheets, `compare.py` runs them; `tools/sheets/bank_labels.py` puts the proven labels into an extraction.
- `server/src/bank-add/` and `server/src/cli/bank-add.ts` - adds the marked payments as app records with a `bank_ref`; an import stops when one of them is new in a sheet (`doubles.ts`).
- `server/src/translations/` and `server/src/cli/texts-translate.ts` - the Ukrainian text of a stored note or balance name: `shown-text.ts` is the SQL that every read and the search use, `known-wordings.ts` runs in each import.
- `src/app/core/api/` - the API types and `toApiProblem`; `src/app/core/auth/` - session state, guards and the 401 interceptor.
- `src/app/core/i18n/` - the `translations({ en, uk })` tables and the `I18n` service (the language signal, kept in localStorage `money-flow.lang`, and `<html lang>`); `I18nTitleStrategy` translates the page titles. Each feature keeps its texts in a `*.messages.ts`; the shared ones are in `src/app/core/core.messages.ts`.
- `src/styles.scss` - the Material theme (palette in `src/app/theme/_palette.scss`), the design tokens (`--space-*`, `--color-*`) and the shared CSS classes (card, summary-card, section-header, data-table, icon-circle, danger); `src/app/core/theme/` - the light, dark or system theme, kept in `money-flow.theme`.
- `src/app/features/<page>/` - one folder per menu page (home, transactions, budget, bills, accounts, savings, reports, settings) plus `add` (the Add form, opened over any page through `src/app/core/add-opener.ts`), `transaction` and `login`; `src/app/app.routes.ts` also redirects every old address.
- `src/app/core/records-changed.ts` - tells the open page that a record changed; a page reloads through `injectReloadOnChange`. `src/app/core/page-header/`, `period/`, `record-list/`, `progress/`, `chart/` and `empty-state/` are the shared page parts.
- `compose.db.yaml` (PostgreSQL only, owns the volume and the internal network `money-flow-db`), `compose.yaml` (the app only, joins that network), `Dockerfile`, `docker/` - the home stack. Each includes its services from `docker/compose.db.yaml` or `docker/compose.app.yaml`, which name every key they take from `.alfred/.secrets`, so a container never gets a key it does not need.

## Key patterns

- Angular never talks to PostgreSQL; every read and write goes through the API under `/api`.
- Every records statement carries `user_id` from the session, never from input; another user's record answers 404, the same as a missing one.
- A schema change is a new numbered migration with a down file; never edit an applied one.
- Whether a category is a saving or a set-aside list comes from `categories.kind`, which PostgreSQL computes from the name, never from the name itself; the sheet categories stay keyed by their names.
- A refusal carries a stable `reason` (and number-only `params`) beside `code` and `message` (`server/src/http/errors.ts:Reason`); the web shows its own text for each reason, so never show the server's `message`.
- On a record the API's `note` is the column `records.label`; `label` and `labels` in the API always mean a label.
- A category and a label keep one stored name, which records, filters and requests use; `name_uk` is shown, searched and read back from a typed text, never stored in a record or sent as a filter. The web shows and reads names through `src/app/core/category-name/` with `inject(ShownNames).texts`, never the stored name straight in a template.
- A stored note or balance name never changes, because the import finds a marked record again by it. Its Ukrainian text is a row of `text_translations`, joined at each read through `shownText`, so a new read of `records.label` or `balances.label` for a page uses that function.
- Money is an integer count of minor units (`amount_minor`, BIGINT); parse and format it with string math, never floats.
- XSRF uses Angular's default names, the `XSRF-TOKEN` cookie and the `X-XSRF-TOKEN` header; leave HttpClient's XSRF defaults on.
- Every UI text is in a `translations({ en, uk })` table, read through `inject(I18n).text(TABLE)`; the `uk` table must have the same keys (the compiler checks it). Never put English text straight into a template.
- A one-column page grid sets `grid-template-columns: minmax(0, 1fr)`, so a wide table scrolls in its own box and does not widen the page on a phone.

## Private data

- All personal data lives in `private/`, one git-ignored folder: `sheets/` (the workbooks), `analysis/` (everything the tools extract, including `block-labels.json` and `list-flows.json`, the rules that tell a purchase from money moved into or out of a set-aside list), `bank/` (the monobank download, the UKRSIBBANK statements, the comparison and the user's marks in `missing.md` and `rules.md`), `secrets/` (the home CA key, the server key, `backups/`) and `.env.test`. Put any new personal file there, never elsewhere in the repo.
- Never print a cell value or a label from `private/sheets/`, `private/analysis/`, `private/bank/` or `private/translations/`, and never copy one into a tracked file. Check `.alfred/.secrets` (the passwords and the bank token), `private/secrets/` and `private/.env.test` for presence only, never print a value. The tracked template of its keys is `docker/env-examples/secrets.example`.
- `git clean -fdx` deletes `private/`: never run it here.
- To keep the folder elsewhere, set `MONEY_FLOW_PRIVATE` (read by `tools/sheets` and the server tests), and for Compose and the `docker/` scripts `MONEY_FLOW_SECRETS` and `MONEY_FLOW_SEED_DIR`.
- Run `-m tools.sheets.privacy_check` before every commit; it must report 0 private labels. It looks for the texts of the sheets, of `private/bank/` and of `private/translations/` in every committable file; an ordinary word that it reports goes in `private/analysis/privacy-allowlist.txt`.

## Testing approach

- Server specs run against a real PostgreSQL: the global setup drops and re-creates `money_flow_test` and refuses any database not named `*_test` on localhost port 55432. Route specs use Fastify `inject`.
- Web specs run in jsdom with `HttpTestingController`; no Router or service mocks for the guards.
- A Ukrainian spec checks the rendered view with `expectNoEnglish` from `src/testing/no-english.ts`.
- No E2E runner: login, add, delete and the layout at 375px and 1280px are checked by hand in Chrome against a running server.
- `tools/sheets` tests build synthetic workbooks with `ZZ-` labels in `tests/fixtures.py`; they never read `private/sheets`.
