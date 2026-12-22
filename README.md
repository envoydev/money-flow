# MoneyFlow

A personal money tracker for one household. The Angular app talks to a Node HTTPS API in `server/`, which keeps the data in one PostgreSQL database in a Docker container on the home Mac. At most 2 users; accounts are created from the command line.

- **Sheets analysis:** `tools/sheets` reads the budget workbooks and proposes the ledger schema in `docs/db/schema.sql`; see `docs/db/schema.md`.
- **Pages:** Home, Transactions, Budget, Bills, Accounts, Savings, Reports and Settings. The Add button is on every page and opens one form: Spend, Income or Move.
- **Categories and labels:** create them in Settings or while adding a transaction, and pick an icon for your own categories; names that differ only in case (Investment, investment) are one name.
- **Budget:** plan a spend per category, month and currency, or copy last month's plans; the Add form shows what was planned, spent and left for the category.
- **Bills:** what is to pay, overdue and paid in the period. 'Mark as paid' turns a bill into a spend, and Undo turns it back.
- **Savings:** what each saving and each sum set aside for spending holds, with a target amount and a date when you set them. Money put into a saving leaves the account you name.
- **Language and theme:** English or Ukrainian, switched in Settings or on the sign-in page, and a light, dark or system theme, switched in the menu or in Settings. Both are kept in the browser.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 22.3.0.

## Running it at home

You need Docker Desktop. The home stack is two Compose projects on the same Mac:

- `compose.db.yaml` (project `money-flow-db`) runs only PostgreSQL. Start it once and keep it running. It owns the data volume `home-postgres-data` and the internal network `money-flow-db`, and publishes no host port.
- `compose.yaml` (project `money-flow`) runs only the app. It joins `money-flow-db` and connects to the database by its service name, `postgres`. Starting, stopping or rebuilding the app never touches the database.

From the repository root, the first time (`<username>` is your sign-in name):

```bash
MONEY_FLOW_SEED_USERNAME=<username> bash docker/make-secrets.sh
bash docker/make-certs.sh
docker volume create home-postgres-data
docker compose -f compose.db.yaml up -d --wait
docker compose up -d --build
curl --cacert private/secrets/tls/ca.crt https://localhost:8443/api/health
```

The health check answers `{"status":"ok"}`. Both scripts write only git-ignored files under `private/secrets/` and never overwrite an existing file:

| File                           | Used by           | Holds                                                                        |
| ------------------------------ | ----------------- | ---------------------------------------------------------------------------- |
| `private/secrets/database.env` | `compose.db.yaml` | `POSTGRES_PASSWORD` (the superuser) and `APP_DB_PASSWORD` (the app's role)   |
| `private/secrets/app.env`      | `compose.yaml`    | `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD` (the app's role) |
| `private/secrets/tls/`         | `compose.yaml`    | the home CA and the server certificate                                       |
| `private/secrets/seed.env`     | `compose.yaml`    | `SEED_USERNAME` and `SEED_PASSWORD` (the first user, see below)              |

`database.env.example`, `app.env.example` and `seed.env.example` in `docker/env-examples/` show each file's keys with placeholder values. `make-certs.sh` puts `localhost`, `127.0.0.1`, the Mac's `.local` name and its current LAN address into the server certificate; when the LAN address changes, run it again and then `docker compose restart money-flow`.

`APP_DB_PASSWORD` in `database.env` and `PGPASSWORD` in `app.env` must stay equal. To change the app's password, edit both, rerun the init script (below), then `docker compose up -d --force-recreate`.

Both Compose files read these optional variables, for a second copy of the stack next to the real one:

| Variable                | Default              |
| ----------------------- | -------------------- |
| `MONEY_FLOW_SECRETS`    | `./private/secrets`  |
| `MONEY_FLOW_DB_VOLUME`  | `home-postgres-data` |
| `MONEY_FLOW_DB_NETWORK` | `money-flow-db`      |
| `MONEY_FLOW_PORT`       | `8443`               |
| `MONEY_FLOW_IMAGE`      | `money-flow:local`   |
| `MONEY_FLOW_SEED_DIR`   | `./private/analysis` |

`make-secrets.sh` and `make-certs.sh` also honour `MONEY_FLOW_SECRETS`.

### The first start

On its first start, the app creates the user from `private/secrets/seed.env` and imports the whole history from `private/analysis/` (mounted read-only at `/seed`; run the sheets pipeline first, see Running the sheets tools below). It does this only while the database has no user at all, in one transaction, and it keeps nothing unless the record-by-record check (`sheets:check`) passes; a failure stops the start and the log names the step. Every later start skips it, so records you edit in the app are never replaced.

`make-secrets.sh` writes `private/secrets/seed.env` only when `MONEY_FLOW_SEED_USERNAME` is set, with a random 24-character password. Copy that password into your password manager: the app has no password change. Without `seed.env` the app starts with no user.

Create any other user (the command asks for the password twice; at least 12 characters):

```bash
docker compose exec -it money-flow npm run user:add -- <username>
```

Then open `https://localhost:8443` on the Mac, or `https://<mac-name>.local:8443` on a phone in the same network.

### Trusting the home certificate

The server certificate is signed by the home CA in `private/secrets/tls/ca.crt`. Trust that file once per device; never copy `private/secrets/tls/ca.key` anywhere.

- **Mac:** open `private/secrets/tls/ca.crt` in Keychain Access, add it to the login keychain, then set it to 'Always Trust'.
- **iPhone:** send `ca.crt` to the phone, install the profile in Settings, then turn on full trust for it in Settings > General > About > Certificate Trust Settings.
- **Android:** install `ca.crt` from Settings > Security > Encryption & credentials > Install a certificate > CA certificate.

### Keeping the data safe

- `docker compose down` stops only the app. `docker compose -f compose.db.yaml down` stops the database and keeps the data, because the database lives in the external volume `home-postgres-data`. Never run `down -v` or remove that volume.
- Before a rebuild that may change the schema, take a dump and keep the old image. The dump holds all your records, so it goes outside the repository:

```bash
mkdir -p ~/money-flow-backups
docker compose -f compose.db.yaml exec -T postgres pg_dump -U postgres -Fc money_flow > ~/money-flow-backups/money_flow-$(date +%F).dump
docker tag money-flow:local money-flow:prev
```

- To prove that a rebuild lost nothing, compare the data before and after it. `data:fingerprint` reads row counts, checksums, period totals and account balances, and prints `0 differences` when they are the same. It never replaces a saved file. Stop the app first, so that nothing writes between the two runs:

```bash
docker compose build
docker compose stop money-flow
docker compose run --rm -v ~/money-flow-backups:/backups money-flow npm run data:fingerprint -- --save /backups/before.json
docker compose up -d --wait
docker compose run --rm -v ~/money-flow-backups:/backups money-flow npm run data:fingerprint -- --compare /backups/before.json
```

- A sheet import gives the sheet records new ids, so after an import `records`, `record labels`, `record flags` and `workbook balances` always differ. The parts `... by sheet cell` name each row by its cell: they differ only where the sheets changed.

- If the first database start failed half way, the `money_flow` role may be missing while PostgreSQL reports healthy. Rerun the init script by hand: `docker compose -f compose.db.yaml exec postgres bash /docker-entrypoint-initdb.d/10-money-flow.sh`. It prints `role money_flow created` or `role money_flow updated`.

### Switching over from the single stack

Up to commit `c8ea8ee` one `compose.yaml` ran both containers. These steps move to the two projects and keep the data, because both use the same volume. Run them yourself, one block at a time, and stop at the first error. Every command names its project and finds the container with `ps -q`.

1. Back up and count the rows while the old stack still runs:

```bash
mkdir -p ~/money-flow-backups
old_db=$(docker compose -p money-flow ps -q postgres)
docker exec "$old_db" pg_dump -U postgres -Fc money_flow > ~/money-flow-backups/before-split-$(date +%F).dump
docker exec "$old_db" psql -U postgres -d money_flow -At -c \
  "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM records), (SELECT count(*) FROM storages)" \
  | tee ~/money-flow-backups/before-split-counts.txt
```

2. Write the new env files. Secret files made before `private/` existed are in `secrets/`: move them to `private/secrets/` first (all but the `*.example` files). `make-secrets.sh` copies the passwords from the old `private/secrets/postgres-superuser-password` and `private/secrets/money-flow-db.env`, which the volume was created with. Keep the old files until step 5 passes.

```bash
bash docker/make-secrets.sh
```

3. Stop the old stack. The volume stays.

```bash
docker compose -p money-flow down --remove-orphans
```

4. Start the database project, wait until it is healthy, then start the app:

```bash
docker compose -f compose.db.yaml up -d --wait
docker compose up -d --build
```

5. Compare the counts with step 1, and check the health:

```bash
new_db=$(docker compose -p money-flow-db ps -q postgres)
docker exec "$new_db" psql -U postgres -d money_flow -At -c \
  "SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM records), (SELECT count(*) FROM storages)" \
  | diff - ~/money-flow-backups/before-split-counts.txt && echo "counts match"
curl --cacert private/secrets/tls/ca.crt https://localhost:8443/api/health
```

When it prints `counts match` and `{"status":"ok"}`, sign in once in the browser. Then you can delete `private/secrets/postgres-superuser-password` and `private/secrets/money-flow-db.env`.

To roll back, run the old single stack from git. It reads the old secret files, so this works only while you still have them:

```bash
docker compose down
docker compose -f compose.db.yaml down
git show c8ea8ee:compose.yaml | sed 's#\./secrets/#./private/secrets/#' > compose.single.yaml
docker compose -f compose.single.yaml up -d --wait
```

Count the rows again as in step 1, with `docker compose -p money-flow ps -q postgres`. Only if the counts differ, restore the dump into the old stack's container with `pg_restore -U postgres --clean --if-exists -d money_flow`. Then delete `compose.single.yaml`. The init scripts run only on an empty volume, so the old stack starts on the kept data without them.

### Importing the old budget sheets

The first start already imports the history for the seeded user. `sheets:import` loads the extraction of the old workbooks (`private/analysis/`) into the database for one user, for any other user or a later re-import. Run the sheets pipeline first, including `-m tools.sheets.reconcile`; see Running the sheets tools below. Create the user first, then try a dry run, which prints the counts and saves nothing:

```bash
docker compose run --rm -v "$PWD/private/analysis:/import" money-flow npm run sheets:import -- <username> /import --dry-run
docker compose run --rm -v "$PWD/private/analysis:/import" money-flow npm run sheets:import -- <username> /import
```

- It prints `records N, balances N, flags N, skipped cells N, total mismatches N files`. An unknown username loads nothing and says so.
- Every extracted record and balance loads. A record the extraction was unsure about gets a flag. Cells with no record and files whose totals do not match their records are listed in `private/analysis/import-report.md`, which is git-ignored and is written only after a real run.
- The load is all or nothing, in one transaction.
- A record with no day shows in its sheet's month and counts in the month and year totals.
- A second run replaces only that user's imported records and balances; records entered in the app stay. The category, the labels and the counted mark you set on an imported record stay. A bill you marked as paid stays paid, unless its row changed in the sheet. An imported record you deleted in the app comes back; run `sheets:check` before the import, it lists such records.

## Development server

Start the home stack first (the API), then the Angular dev server:

```bash
npm start
```

Open `http://localhost:4200/`. The dev server sends `/api` to `https://localhost:8443` and reloads the app whenever you change a source file.

## Server tests

The server tests need the test container `money-flow-pg-test` on `127.0.0.1:55432` and a git-ignored `private/.env.test` naming it. They drop and re-create only the `money_flow_test` database:

```bash
npm --prefix server test
npm --prefix server run typecheck
```

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running the sheets tools

The tools need Python 3.12 and a virtual environment at `tools/sheets/.venv`:

```bash
python3 -m venv tools/sheets/.venv
tools/sheets/.venv/bin/pip install -r tools/sheets/requirements.txt
tools/sheets/.venv/bin/python -m unittest discover -s tools/sheets/tests -t .
```

## Credits

Design: based on [Finance Management System - Animated Dashboard UI (Responsive)](https://www.figma.com/community/file/1603017449693839865/finance-management-system-animated-dashboard-ui-responsive) by [Khalil Bhatti](https://www.figma.com/@itskhalil), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The layout, colours and texts are changed for MoneyFlow; the logo, photos and illustrations are not used.

Icons: Font Awesome Free, CC BY 4.0. Font: Manrope, SIL Open Font License 1.1.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
