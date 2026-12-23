# money-flow ledger schema

PostgreSQL is the engine. The live schema is the migrations in `server/migrations/`: 0001 ports the tables of `docs/db/schema.sql` (BIGINT identity keys, TIMESTAMPTZ, DATE, BIGINT money), 0002 adds the login columns and the `sessions` table, 0003 adds the currency rows UAH, USD and EUR, 0004 adds storages, their opening amounts, moves and the record links, 0005 adds the nullable `storages.archived_at`, 0006 adds `source_cells.item`, so one cell that lists several items loads as one record per item. 0009 makes category and tag names unique per user in any case, merging case twins into the sheet spelling or the most-used one; 0010 adds `category_plans`; 0011 adds `records.counted`; 0012 adds `records.paid_on`; 0013 adds `savings_goals`; 0014 adds `categories.icon`; 0015 adds `category_kind` and `categories.kind`; 0016 adds `categories.name_uk` and `tags.name_uk`; 0017 adds `records.bank_ref`; 0018 adds `records.came_back`. The server applies them at start under a PostgreSQL advisory lock.

`docs/db/schema.sql` stays the SQLite proposal that the analysis of `private/sheets` (99 workbooks, layout groups L01-L14) produced; the sheet tools test against it. It is a design and holds no data.

Checked by `tools/sheets/tests/test_schema.py` (synthetic rows only) and `sqlite3 -bail :memory: '.read docs/db/schema.sql'`. Every table is `STRICT`, which needs SQLite 3.37 or later.

## Connection-open sequence (SQLite proposal only)

These statements apply to `schema.sql` in SQLite, as the sheet tools use it; the PostgreSQL server needs none of them:

```sql
PRAGMA foreign_keys = ON;      -- per connection; SQLite leaves it OFF by default
PRAGMA busy_timeout = 5000;    -- per connection; a contended writer waits, not SQLITE_BUSY
PRAGMA journal_mode = WAL;     -- persists on the file; an in-memory database reports 'memory'
PRAGMA synchronous = NORMAL;   -- per connection; the usual balance with WAL
```

## Tables

| Table            | Holds                                                            | Keys and constraints                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`          | one row per person                                               | `id` PK; `name` UNIQUE, not blank                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `currencies`     | ISO 4217 code and minor-unit exponent (UAH, USD, EUR: 2)         | `code` PK, 3 upper-case letters; `exponent` 0-4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `categories`     | each user's own categories                                       | `id` PK; UNIQUE (`user_id`, lower(`name`)), so one name in any case (from 0009); UNIQUE (`user_id`, `id`) as the composite FK target; FK `user_id` -> `users` RESTRICT; `icon` NULL or the key of the picked icon (from 0014); `kind` computed from `name` by `category_kind`: `sheet`, `pot`, `savings` or `custom` (from 0015); `name_uk` NULL or the Ukrainian text of the name, which the Ukrainian view shows (from 0016)                                                                                                                                                                                                                                                                                                                                                                                                        |
| `tags`           | each user's own tags                                             | same keys as `categories`; `name_uk` as in `categories`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `source_files`   | one row per imported workbook                                    | `id` PK; `path` UNIQUE; `sha256`; `layout_group` matches `L[0-9][0-9]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `source_cells`   | the provenance of one record or balance: file, sheet, cell range | `id` PK; UNIQUE (`source_file_id`, `sheet`, `cell_range`, `item`), so one source cell or cell item cannot load twice (`item` 0 = the whole cell, from 0006); `extract_id` UNIQUE (the extraction's id); `kind` is 'record' or 'balance', with UNIQUE (`id`, `kind`); FK -> `source_files` RESTRICT                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `records`        | money movements: income, spend, transfer, carry-over, planned    | `id` PK; UNIQUE (`user_id`, `id`); `source_cell_id` UNIQUE, NULL for a record entered in the app; FK (`source_cell_id`, `source_kind`) -> `source_cells` (`id`, `kind`) RESTRICT, `source_kind` fixed to 'record'; FK (`user_id`, `category_id`) -> `categories` (`user_id`, `id`) RESTRICT; FK `currency` -> `currencies` RESTRICT; `direction` CHECK; date CHECKs; `period_start <= period_end`; `counted` NOT NULL, FALSE leaves the record out of the totals (from 0011); `paid_on` NULL except on a planned bill marked as paid, which keeps its due day in `occurred_on` (CHECK: spend only, from 0012); `bank_ref` NULL except on a record that `bank:add` made, UNIQUE per user (from 0017); `came_back` NOT NULL, TRUE for money that went out and came back or the other way round (CHECK: never with `counted`, from 0018) |
| `record_tags`    | the many-to-many link between records and tags                   | PK (`record_id`, `tag_id`); FK (`user_id`, `record_id`) -> `records` CASCADE; FK (`user_id`, `tag_id`) -> `tags` CASCADE                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `category_plans` | what a user plans to spend on one category in one month          | `id` PK; UNIQUE (`user_id`, `period_month`, `category_id`, `currency`); `period_month` a first-of-month DATE (CHECK); `amount_minor` BIGINT > 0, so a removed plan is a deleted row; FK (`user_id`, `category_id`) -> `categories` (`user_id`, `id`) RESTRICT; FK `currency` -> `currencies` RESTRICT (from 0010)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `savings_goals`  | what a user wants to have saved in one saving, and by when       | `id` PK; UNIQUE (`user_id`, `category_id`, `currency`); `target_minor` BIGINT > 0, so no goal is no row; `due_on` DATE, NULL when no date is set; FK (`user_id`, `category_id`) -> `categories` (`user_id`, `id`) RESTRICT; FK `currency` -> `currencies` RESTRICT (from 0013)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `record_flags`   | the review flags the extraction raised on a kept record          | `id` PK; UNIQUE (`record_id`, `flag`); FK (`user_id`, `record_id`) -> `records` CASCADE; `resolved_at` NULL until the user settles it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `balances`       | point-in-time snapshots: pot, on hand, debts, holdings, ledger   | `id` PK; `source_cell_id` UNIQUE; FK (`source_cell_id`, `source_kind`) -> `source_cells` (`id`, `kind`) RESTRICT, `source_kind` fixed to 'balance', so a cell feeds a record or a balance, never both; `kind` CHECK; FK `currency` -> `currencies` RESTRICT                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

House columns:

- Every table has `created_at` and `updated_at`, as ISO-8601 UTC text with milliseconds.
- `users`, `categories`, `tags`, `records`, `record_flags` and `balances` also have `version INTEGER NOT NULL DEFAULT 1`.
- The junction table, the provenance tables and `currencies` do not have `version`, because the app does not edit those rows in place.

Every foreign key states its `ON DELETE` action, either RESTRICT or CASCADE. None uses SET NULL, which on a composite (`user_id`, `id`) key would null the NOT NULL `user_id`. Every foreign key column is the leading column of an index, except `currency` in `category_plans` and `savings_goals`, because a currency row is never deleted.

### How one user's data stays apart

- A record may reference only its own user's category, and a record-tag link may join only one user's record and tag.
- Composite foreign keys enforce both rules against UNIQUE (`user_id`, `id`).
- A record with a NULL `category_id` skips the category check, because SQLite does not enforce a composite FK when any of its columns is NULL.
- `source_files` and `source_cells` carry no `user_id` on purpose: the household keeps one set of workbooks for everyone, so any user's record may cite any workbook cell.

### Dates

- `occurred_on`, `period_start` and `period_end` are `YYYY-MM-DD` text.
- A CHECK rejects any other shape, and `date(x) = x` rejects a day that does not exist.
- `occurred_on` is NULL for a record with no day (see the decisions below).

## Money representation - measured

`amount_minor` is an INTEGER count of the currency's minor units. This choice was measured before it was fixed:

- `tools/sheets/money_check.py` converts each extracted amount to minor units at its currency's ISO 4217 exponent, then back.
- Result: 9 360 amounts (records and balances), 0 that do not convert exactly. Per currency: UAH 8 938, USD 261, EUR 161.
- A STRICT INTEGER column rejects 12.5 (tested), and no column holds money as REAL or NUMERIC.

## Decisions the data left open - flagged

| Decision                                                               | Chosen                                                                                                                        | Why                                                                                                                                             | Alternative                                                                |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| One table with a direction column, or separate income and spend tables | One `records` table with `direction` IN ('income', 'spend', 'transfer', 'carry_over', 'planned')                              | 5 directions share every column. Totals per direction are a `WHERE`.                                                                            | Separate tables would duplicate the columns and every FK                   |
| Integer minor units or decimal text                                    | INTEGER minor units                                                                                                           | measured: 0 amounts fail to convert (above)                                                                                                     | decimal TEXT, if a later source has more decimals than its currency allows |
| A record with no day                                                   | `occurred_on` NULL; the period (`period_start`, `period_end`) is always set                                                   | Phase 1 answer: store the period, no day. 3 428 of 7 533 records have no day.                                                                   | inventing a day would alter the record                                     |
| Transfers                                                              | `direction = 'transfer'`, one row per source cell                                                                             | the sheets record one side of a move (the funding row, or the savings row). No pairing is invented. A plus goes into a list, a minus leaves it. | a two-leg transfer table, once accounts exist                              |
| Refunds and corrections                                                | a signed `amount_minor` (a negative spend is money back), flagged when the extraction saw it                                  | a refund keeps its minus; a purchase from a set-aside list is written with a minus there, so the extraction stores it with a plus               | a separate refund direction                                                |
| Balances                                                               | their own `balances` table, never records                                                                                     | Phase 1 answer: snapshots, not records                                                                                                          | -                                                                          |
| Planned rows                                                           | `direction = 'planned'` (done flag FALSE)                                                                                     | Phase 1 answer: TRUE paid, FALSE planned                                                                                                        | -                                                                          |
| Categories and tags                                                    | category = the block the record came from; tags = the extraction's tags (for example the source block kind, or `not_counted`) | each user owns and renames their own                                                                                                            | -                                                                          |

## Loading map - extraction to tables

| Extraction field                         | Column                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `source.file`                            | `source_files.path` (`sha256` of the file, `layout_group` from `layouts.json`)                           |
| `source.sheet`, `source.range`           | `source_cells.sheet`, `source_cells.cell_range`; `kind` = 'record' or 'balance' by the file it came from |
| `id`                                     | `source_cells.extract_id`                                                                                |
| `date`                                   | `records.occurred_on` (NULL when absent)                                                                 |
| `period_start`, `period_end`             | the same columns                                                                                         |
| `amount` + `currency`                    | `amount_minor` = amount x 10^exponent, exactly; `currency`                                               |
| `direction`                              | `records.direction`                                                                                      |
| `label`                                  | `records.label`, verbatim, spaces kept (NULL in 2 records)                                               |
| `category`                               | `categories.name` for the owning user -> `records.category_id`                                           |
| `tags`                                   | `tags.name` -> `record_tags`                                                                             |
| `unknowns.jsonl` rows with a `record_id` | `record_flags.flag` (the 'seen' text)                                                                    |
| `balances.jsonl` `kind`, `label`         | `balances.kind`, `balances.label`                                                                        |

## Layout versions - mapping

This section refers to cells by range only, not by label. Per-variant ranges and the label rules are in `private/analysis/formats.md`, which is git-ignored because it quotes the sheets.

Old family, L01-L10. One month sheet, plus pot sheets from L02 on:

| Cells                                                                                                  | Goes to                                                                                         |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| B1 (period start), D1 (period end)                                                                     | `period_start`, `period_end` of every row in the file                                           |
| income rows A3:B(total row - 1)                                                                        | `records`, income; the carry-over row is carry_over                                             |
| mandatory rows D3:E(total row - 1)                                                                     | `records`, spend, or transfer when the row funds a pot or block                                 |
| daily rows G2:I32                                                                                      | `records`, spend; `occurred_on` from G                                                          |
| personal, subscriptions and apartment blocks in the lower area (A:B, D:E)                              | `records`, spend                                                                                |
| pot sheets, a block per pot                                                                            | `records`, spend (budget pots) or signed rows (ledger pots); pot balance rows -> `balances` pot |
| lower-area debt, on-hand, USD and EUR rows; debts at P1:S20 (L08)                                      | `balances`                                                                                      |
| totals: B12/E12 (L01-L02) or B15/E15 (L03 on), I33, the lower-area total rows, right-block totals in N | not stored; reconciliation checks them                                                          |

| Group | Files | Differs from the family table                                                    |
| ----- | ----- | -------------------------------------------------------------------------------- |
| L01   | 34    | income A3:B11, mandatory D3:E11, E11 is a rate (parameter); totals B12, E12, I33 |
| L02   | 1     | adds the pots sheet; totals B12, E12, I33                                        |
| L03   | 9     | income and mandatory to row 14; totals B15, E15, I33                             |
| L04   | 7     | as L03; includes the old blank template (no records)                             |
| L05   | 9     | as L03, plus the lower-area total rows                                           |
| L06   | 7     | right block from M1 (spends; totals in N); lower area from A21 / D21             |
| L07   | 8     | a spends sheet replaces the pots sheet                                           |
| L08   | 1     | each pot's row 3 is its total; debts P1:S20                                      |
| L09   | 4     | USD and EUR columns and rows (their own currency)                                |
| L10   | 1     | as L09                                                                           |

New family, L11-L14. A month sheet plus four side sheets:

| Cells                                                                 | Goes to                                                                                                    |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| month sheet B1, D1                                                    | the period                                                                                                 |
| month sheet income A3:B14                                             | `records`, income / carry_over                                                                             |
| month sheet mandatory D3:E14                                          | `records`, spend; transfer when a side sheet's formula funds from it                                       |
| month sheet savings G3:H5 (UAH / USD / EUR) and on-hand D20:E24       | `balances`                                                                                                 |
| daily, planned and subscriptions side sheet: A:C, E:H, J:M from row 5 | `records`: daily spend; planned rows spend when done, planned when not; `occurred_on` from the date column |
| pots side sheet, 3-column blocks from row 5                           | `records`, spend, dated                                                                                    |
| savings side sheet, UAH A:E, USD G:K, EUR M:Q from row 5              | `records`, transfer (signed), in the block's currency                                                      |
| debts side sheet A:D, F:I                                             | `balances`, debt, currency per column                                                                      |
| totals: B15, E15, side-sheet rows 2-4, savings rows 2-3               | not stored; reconciliation checks them                                                                     |

| Group | Files | Differs from the family table                                                                             |
| ----- | ----- | --------------------------------------------------------------------------------------------------------- |
| L11   | 2     | first new layout; its side sheet's middle block holds planned mandatory rows; B20:B28 are links (derived) |
| L12   | 1     | as L13 with an earlier variant                                                                            |
| L13   | 13    | the family table as written; includes the current blank template (no records)                             |
| L14   | 2     | as L13 with later variants                                                                                |

## Settled by the server work

- Login fields: migration 0002 adds `users.username` (lowercase, 3-32 of `a-z 0-9 . _ -`) and `users.password_hash` (scrypt), and the `sessions` table.
- Migration numbering: the server's own sequence in `server/migrations/`, tracked in `schema_migrations`; the browser app's SQLite migrations are removed.
- Concurrency: the `version` column is in place; the API has no update route yet, so nothing increments it.
- Sheets import (`npm run sheets:import`): it loads the extraction for one user in one transaction. A re-run deletes only that user's records and balances that have a `source_cell_id`, removes source cells and files nothing links to any more, and inserts the extraction again; records entered in the app (no `source_cell_id`) stay. Categories and tags are added, never deleted. Cells already linked to another user's rows stop the load.
- Month of an imported record: the sheet's month. Records and totals group by `period_start`, so a record with no day shows in its sheet's period (16th to 15th). A dated record keeps its sheet period, unless its day is after the period's end: then it moves to the period that holds its day - another sheet's period when one holds it, else one computed from its sheet's start day (`tools/sheets/periods.py`).
- Known limit: migration 0002 adds `username` and `password_hash` as `NOT NULL` with no backfill, so it fails on a restored pre-0002 database that already holds users. Revisit if such a dump is ever restored: backfill both columns in a migration before 0002 runs.

## Open from the data

The analysis leaves these items for the user to settle before loading. Details are in `private/analysis/unknowns.md` and `reconciliation.md`, both git-ignored.

- 4 files (2026 April, July, September, October) have cached totals that do not match the records in their ranges. Each failing range holds only extracted records.
- 4 189 unknowns. 3 731 of them are on a kept record and become `record_flags`. 458 are cells with no record (text amounts, numbers outside every block, pot-balance mismatches); none of these is loaded until settled.
