# Money Flow

A personal money tracker for one household. The Angular app in `client/` talks to a .NET HTTPS API in `server/`, which keeps the data in one PostgreSQL database in a Docker container on the home Mac. At most 2 users; accounts are created from the command line.

- **Sheets analysis:** `tools/sheets` reads the budget workbooks and extracts their records for the import. `docs/db/schema.md` explains the tables.
- **Pages:** Home, Transactions, Budget, Bills, Accounts, Savings, Reports and Settings. The Add button is on every page and opens one form: Spend, Income or Move.
- **Categories and labels:** create them in Settings or while adding a transaction, and pick an icon for your own categories; names that differ only in case (Investment, investment) are one name.
- **Ukrainian names:** give a category, a label or a saving a second name in Ukrainian, when you create it in Settings or Savings, or later with the pencil in Settings. The Ukrainian view shows it and finds by it; records and the English view keep the first name.
- **Budget:** plan a spend per category, month and currency, or copy last month's plans; the Add form shows what was planned, spent and left for the category.
- **Bills:** what is to pay, overdue and paid in the period. 'Mark as paid' turns a bill into a spend, and Undo turns it back.
- **Savings:** what each saving and each sum set aside for spending holds, with a target amount and a date when you set them. Money put into a saving leaves the account you name.
- **From where:** each spend shows the card, the wallet or the saving that paid it. For a record from the sheets the bank's payments name it, with 'probably' where no payment proves it; pick another account on the transaction's page and the next import keeps your choice. These accounts do not move a balance.
- **Balances:** a card shows the bank's own figure and its day, plus the transactions that you typed in the app for later days. Nobody types a balance over: only a spend, an income, a move or a newer amount of the bank changes it. The wallet starts from the last cash count of the sheets.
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

The health check answers `{"status":"ok"}`. Both scripts write only git-ignored files. They never overwrite a password or the home CA; `make-certs.sh` makes a new server key and certificate each time, valid for 825 days:

| File                   | Used by           | Holds                                                                                                                                                                                 |
| ---------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.alfred/.secrets`     | `compose.db.yaml` | `PG_SUPER_USER_PASSWORD` (the superuser) and `PG_PASSWORD` (the app's role)                                                                                                           |
| `.alfred/.secrets`     | `compose.yaml`    | `PG_HOST`, `PG_PORT`, `PG_DATABASE`, `PG_USER` and `PG_PASSWORD` (the app's role); `SEED_USERNAME` and `SEED_PASSWORD` (the first user, see below); the mail keys (see 'Email' below) |
| `private/secrets/tls/` | `compose.yaml`    | the home CA and the server certificate                                                                                                                                                |

`docker/env-examples/secrets.example` shows the keys of `.alfred/.secrets` with placeholder values. Each Compose file includes its services from `docker/`, where every key it takes is named, so other keys in the file never reach a container. `make-certs.sh` puts `localhost`, `127.0.0.1`, the Mac's `.local` name and its current LAN address into the server certificate; when the LAN address changes or the certificate expires, run it again and then `docker compose restart money-flow`.

To change the app's password, edit `PG_PASSWORD`, run `docker compose -f compose.db.yaml up -d --wait --force-recreate`, rerun the init script (below), then `docker compose up -d --force-recreate`.

Both Compose files read these optional variables, for a second copy of the stack next to the real one:

| Variable                  | Default              |
| ------------------------- | -------------------- |
| `MONEY_FLOW_SECRETS`      | `./private/secrets`  |
| `MONEY_FLOW_SECRETS_FILE` | `.alfred/.secrets`   |
| `MONEY_FLOW_DB_VOLUME`    | `home-postgres-data` |
| `MONEY_FLOW_DB_NETWORK`   | `money-flow-db`      |
| `MONEY_FLOW_PORT`         | `8443`               |
| `MONEY_FLOW_IMAGE`        | `money-flow:local`   |
| `MONEY_FLOW_SEED_DIR`     | `./private/analysis` |

`MONEY_FLOW_SECRETS` is the folder that holds `tls/`; `make-certs.sh` honours it too, and `make-secrets.sh` honours `MONEY_FLOW_SECRETS_FILE`.

### The first start

On its first start, the app creates the user from `SEED_USERNAME` and `SEED_PASSWORD` and imports the whole history from `private/analysis/` (mounted read-only at `/seed`; run the sheets pipeline first, see Running the sheets tools below). It does this only while the database has no user at all, in one transaction, and it keeps nothing unless the record-by-record check (`sheets:check`) passes; a failure stops the start and the log names the step. Every later start skips it, so records you edit in the app are never replaced.

`make-secrets.sh` adds the two keys only when `MONEY_FLOW_SEED_USERNAME` is set, with a random 24-character password. Copy that password into your password manager. After the first start you can delete both lines: the app uses them only while the database has no user. Without them a new database starts with no user.

Create any other user (the command asks for the password twice; 12 to 256 characters):

```bash
docker compose exec -it money-flow money-flow user:add <username>
```

If a password is known to someone else, or a phone that is signed in is lost, set a new password. The command asks for it twice, signs that user out on every device and removes the user's email, because a stranger could have set it; save the email again in Settings afterwards:

```bash
docker compose exec -it money-flow money-flow user:password <username>
```

A user who knows the current password changes it in Settings, which signs out every other device. If a stranger knew the password, also check the email on the same page. A user who forgot it uses 'Forgot password?' on the login page, once an email is set up (below).

Then open `https://localhost:8443` on the Mac, or `https://<mac-name>.local:8443` on a phone in the same network.

### Email

The app sends two mails: the link that confirms an email saved in Settings, and the link that sets a new password. It needs these keys in `.alfred/.secrets`; put a value with `$`, `#` or a space in single quotes:

| Key                          | Holds                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `SMTP_HOST`, `SMTP_PORT`     | the mail server; port 465 uses TLS from the start, any other port must offer STARTTLS                                  |
| `SMTP_USER`, `SMTP_PASSWORD` | the login at the mail server                                                                                           |
| `MAIL_FROM`                  | the sender, for example `you@example.com` or `'Money Flow <you@example.com>'`                                          |
| `APP_URL`                    | the `https` address that the phone or the Mac opens, for example `https://my-mac.local:8443`; each link starts with it |

Run `docker compose up -d` after you change a key. When a key is missing or wrong, the app still starts: Settings and the start log name the keys, and nobody can save an email or ask for a link.

Save your email in Settings with your current password, then open the link in the mail within 24 hours. Only a confirmed email gets a link to set a new password. That link works once, for 30 minutes, and the new password signs the user out on every device.

### Trusting the home certificate

The server certificate is signed by the home CA in `private/secrets/tls/ca.crt`. Trust that file once per device; never copy `private/secrets/tls/ca.key` anywhere.

- **Mac:** open `private/secrets/tls/ca.crt` in Keychain Access, add it to the login keychain, then set it to 'Always Trust'.
- **iPhone:** send `ca.crt` to the phone, install the profile in Settings, then turn on full trust for it in Settings > General > About > Certificate Trust Settings.
- **Android:** install `ca.crt` from Settings > Security > Encryption & credentials > Install a certificate > CA certificate.

### Keeping the data safe

- `docker compose down` stops only the app. `docker compose -f compose.db.yaml down` stops the database and keeps the data, because the database lives in the external volume `home-postgres-data`. Never run `down -v` or remove that volume.
- `bash docker/backup.sh --schedule` saves one checked dump a day (macOS) in the git-ignored `private/secrets/backups/daily/` and removes its own dumps older than 30 days; `--stop` ends it. The dumps are on the same disk as the database, so copy them elsewhere from time to time.
- Before a rebuild that may change the schema, take a dump and keep the old image. The dump holds all your records, so it goes outside the repository:

```bash
mkdir -p ~/money-flow-backups && chmod 700 ~/money-flow-backups
docker compose -f compose.db.yaml exec -T postgres pg_dump -U postgres -Fc money_flow > ~/money-flow-backups/money_flow-$(date +%F-%H%M).dump
docker tag money-flow:local money-flow:prev
```

- To go back to a dump, restore it into a new database, look at it, then swap the two names. The present data stays in `money_flow_old` until you remove it. Stop the app first; put the name of your dump in the third command:

```bash
docker compose stop money-flow
docker compose -f compose.db.yaml exec -T postgres createdb -U postgres -O money_flow money_flow_restore
docker compose -f compose.db.yaml exec -T postgres pg_restore -U postgres --exit-on-error --single-transaction -d money_flow_restore < ~/money-flow-backups/money_flow-<date>.dump
docker compose run --rm -e PGDATABASE=money_flow_restore -v ~/money-flow-backups:/backups money-flow money-flow data:fingerprint --save /backups/restored.json
```

- The last command prints the row count of each part. If you saved a fingerprint with the same version of the app when you took the dump, use `--compare` with that file instead: it must print `0 differences`.
- A dump also holds the passwords and the sign-ins of its day. End the old sign-ins, then swap the databases:

```bash
docker compose -f compose.db.yaml exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -d money_flow_restore -c 'DELETE FROM sessions'
docker compose -f compose.db.yaml exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 \
  -c 'ALTER DATABASE money_flow RENAME TO money_flow_old' \
  -c 'ALTER DATABASE money_flow_restore RENAME TO money_flow' \
  -c 'REVOKE ALL ON DATABASE money_flow FROM PUBLIC'
```

- If you changed a password after the dump, the old one works again now. Set the new one before you start the app. The first command brings an older dump to the schema that the second one needs:

```bash
docker compose run --rm money-flow money-flow migrate
docker compose run --rm money-flow money-flow user:password <username>
```

If you go back to the kept image (below), leave the first command out and put `MONEY_FLOW_IMAGE=money-flow:prev` before the second one. When the kept image is the Node server, use the commands of 'Back to the Node image' instead.

- Start the app:

```bash
docker compose up -d --wait
```

- To undo an update, start the image that you kept instead. The new image would apply its schema changes to the restored data again:

```bash
MONEY_FLOW_IMAGE=money-flow:prev docker compose up -d --no-build --wait
```

- To prove that a rebuild lost nothing, compare the data before and after it. `data:fingerprint` reads row counts, checksums, period totals and account balances, and prints `0 differences` when they are the same. It never replaces a saved file. Stop the app first, so that nothing writes between the two runs:

```bash
docker compose build
docker compose stop money-flow
docker compose run --rm -v ~/money-flow-backups:/backups money-flow money-flow data:fingerprint --save /backups/before.json
docker compose up -d --wait
docker compose run --rm -v ~/money-flow-backups:/backups money-flow money-flow data:fingerprint --compare /backups/before.json
```

- A sheet import gives the sheet records new ids, so after an import `records`, `record labels`, `record flags` and `workbook balances` always differ. The parts `... by sheet cell` name each row by its cell: they differ only where the sheets changed, and `records by sheet cell` also where an account changed.

- If the first database start failed half way, the `money_flow` role may be missing while PostgreSQL reports healthy. Rerun the init script by hand: `docker compose -f compose.db.yaml exec postgres bash /docker-entrypoint-initdb.d/10-money-flow.sh`. It prints `role money_flow created` or `role money_flow updated`.

### Switching to the .NET server

The app was a Node server before. The .NET server works on the same database, with the same passwords, sign-ins and keys, and it changes no table. Run these steps yourself, one block at a time, and stop at the first error.

1. Take a dump, and keep the Node image under a name that no later update takes away:

   ```bash
   mkdir -p ~/money-flow-backups && chmod 700 ~/money-flow-backups
   docker compose -f compose.db.yaml exec -T postgres pg_dump -U postgres -Fc money_flow > ~/money-flow-backups/before-dotnet-$(date +%F-%H%M).dump
   docker tag money-flow:local money-flow:node
   ```

2. Build the new image. The running app does not change yet:

   ```bash
   docker compose build
   ```

3. Stop the app and save a fingerprint of the data:

   ```bash
   docker compose stop money-flow
   docker compose run --rm -v ~/money-flow-backups:/backups money-flow money-flow data:fingerprint --save /backups/before-dotnet.json
   ```

4. Start the new server and compare. The last command must print `0 differences`:

   ```bash
   docker compose up -d --wait
   docker compose run --rm -v ~/money-flow-backups:/backups money-flow money-flow data:fingerprint --compare /backups/before-dotnet.json
   ```

5. Open the app and look at Home and Accounts. When something is wrong, go back to the Node image (below).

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

2. Put the passwords that the volume was created with into `.alfred/.secrets` by hand: the content of the old `postgres-superuser-password` as `PG_SUPER_USER_PASSWORD`, and `PGPASSWORD` from the old `money-flow-db.env` as `PG_PASSWORD`. Then let the script add the other keys. Keep the old files until step 5 passes.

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
docker compose run --rm -v "$PWD/private/analysis:/import" money-flow money-flow sheets:import <username> /import --dry-run
docker compose run --rm -v "$PWD/private/analysis:/import" money-flow money-flow sheets:import <username> /import
```

- It prints `records N, balances N, flags N, skipped cells N, total mismatches N files`. An unknown username loads nothing and says so.
- Every extracted record and balance loads. A record the extraction was unsure about gets a flag. Cells with no record and files whose totals do not match their records are listed in `private/analysis/import-report.md`, which is git-ignored and is written only after a real run.
- The load is all or nothing, in one transaction. It is saved only when every loaded record, balance and total matches the extraction.
- A record with no day shows in its sheet's month and counts in the month and year totals.
- A second run replaces only that user's imported records and balances; records entered in the app stay. The category, the labels and the counted mark you set on an imported record stay, and a bill you marked as paid stays paid. They follow the record when its row moves in the sheet. The app does not delete an imported record, because the next import would bring it back: turn off 'Include in totals' on it instead.
- The import names the account that paid each spend when `private/analysis/paid-from.json` exists, which `-m tools.bank.compare` writes. It prints `paid from: bank N, probably N, chosen by you N, saving N, no account N`, and adds the accounts it needs. It never adds one twice and never replaces an account that you chose.
- It also sets the balance of each bank account from the same file and prints `balances from the banks: N set, N kept`. See Refreshing the balances below for which amount wins.
- Take a dump before the import (see above): it is the way back, also for the accounts, because the records get new ids.
- A bill you paid in the app that the sheet now calls paid keeps the sheet's version. The import names the record, so that you can look at its day.

The import saves nothing and exits 1 in these cases. A dry run stops in the same way:

| Message                     | What to do                                                                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check did not pass`        | Run the sheets pipeline again, then the import. No flag skips this check.                                                                                                                                                      |
| `would lose their marks`    | The named records changed in the sheet or left it. Open them in the app, note what you set, then add `--accept-lost`.                                                                                                          |
| `you added may count twice` | You added a record for a cell that the sheet can now read, or `bank:add` added a payment that you also wrote in the sheet. If it is the same purchase, delete your record in the app and import again. Else add `--keep-both`. |

### Refreshing the balances

An account shows its last known amount and the day of that amount. New bank files bring a newer one. Do the steps in this order, from the repository root.

The first time only, update the app itself before step 1, as in Keeping the data safe above: a dump, `docker compose build`, a fingerprint saved with the new image, `docker compose up -d --wait`, then the compare, which must print `0 differences`. An app from before this change imports with no error and sets no balance.

1. Download the new monobank months. The script asks for one account and month a minute, because the bank allows no more. Run it again until its last line is `ALL DONE`:

   ```bash
   node --env-file=.alfred/.secrets tools/bank/fetch.mjs
   ```

2. For each open UKRSIBBANK account, put a new PDF statement in `private/bank/ukrsibbank/` in place of the old file, from the same first day. Two files that overlap can count a payment twice.
3. Keep a copy of your answers, because the next step drops an answer whose payment is no longer open:

   ```bash
   cp private/bank/open-names.md private/bank/open-names.keep.md
   ```

4. Compare the banks with the sheets, then put your answers back:

   ```bash
   tools/sheets/.venv/bin/python -m tools.bank.compare
   mv private/bank/open-names.keep.md private/bank/open-names.md
   ```

5. Extract again with the new bank labels, and check the result:

   ```bash
   tools/sheets/.venv/bin/python -m tools.sheets.extract
   tools/sheets/.venv/bin/python -m tools.sheets.reconcile
   ```

6. Take a dump, run the import, then check it with `sheets:check`:

   ```bash
   docker compose run --rm -v "$PWD/private/analysis:/import" money-flow money-flow sheets:import <username> /import
   docker compose run --rm -v "$PWD/private/analysis:/import" money-flow money-flow sheets:check <username> /import
   ```

Nobody can change a balance by hand. After an account is added, only a spend, an income, a move or a newer amount of the bank changes it, so each change has a record behind it. When you count the cash and it differs, add a spend or an income for the difference.

The wallet has no bank, so its balance starts from the cash count that the sheets keep. Name that count once in `private/bank/told.json`, with the words that the sheets use for it: `"cash_count": "<name>"`. The balance is then the count at the end of the newest period that is over, plus the cash taken from the banks after it, less the cash put back into them and the later cash spends. Hryvnias that you changed into dollars or euro after the count are not taken off, because no file says how many they were; the next count sets it right.

The import never replaces an amount with no day, which is one that you typed when you added the account. A wallet that was counted with the earlier 'Set the balance' keeps that amount and its day.

Migration 0023 adds the day of an amount. Its down file deletes each amount that has a day, and the next import brings back the bank's. A count from the earlier 'Set the balance' does not come back, so take a dump before you run it.

## Back to the Node image

The image of the earlier Node server, `money-flow:node`, still works on the same database, because the schema is the same. Its commands start with `npm run`, not with `money-flow`. Put the image in front of each command:

```bash
docker compose stop money-flow
MONEY_FLOW_IMAGE=money-flow:node docker compose run --rm -v ~/money-flow-backups:/backups money-flow npm run data:fingerprint -- --save /backups/before-node.json
MONEY_FLOW_IMAGE=money-flow:node docker compose up -d --no-build --wait
MONEY_FLOW_IMAGE=money-flow:node docker compose run --rm -v ~/money-flow-backups:/backups money-flow npm run data:fingerprint -- --compare /backups/before-node.json
```

The last command must print `0 differences`. The container stays healthy with the Compose files of today. A plain `docker compose up` starts the .NET image again.

After you restored a dump, set the passwords that changed since that dump before you start the Node image:

```bash
MONEY_FLOW_IMAGE=money-flow:node docker compose run --rm money-flow npm run user:password -- <username>
```

## Development server

Start the home stack first (the API), then the Angular dev server:

```bash
cd client
npm start
```

Open `http://localhost:4200/`. The dev server sends `/api` to `https://localhost:8443` and reloads the app whenever you change a source file.

## Server tests

The server tests need the test container `money-flow-pg-test` on `127.0.0.1:55432` and a git-ignored `private/.env.test` naming it. They need the .NET SDK that `server/global.json` names. Each test class makes its own database, `money_flow_dotnet_<n>_test`, and drops it at the end; the tests refuse any other server. `MONEY_FLOW_TEST_DATABASE=<name>_test` gives the databases of one run another name:

```bash
cd server
dotnet tool restore
dotnet build -warnaserror
dotnet test
dotnet csharpier check .
```

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run in `client/`:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project, run in `client/`:

```bash
ng build
```

This will compile your project and store the build artifacts in the `client/dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command in `client/`:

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

After you add or change a workbook in `private/sheets/`, run the steps in this order. `extract` stops when a workbook is newer than the last `inventory`:

```bash
tools/sheets/.venv/bin/python -m tools.sheets.inventory
tools/sheets/.venv/bin/python -m tools.sheets.layouts
tools/sheets/.venv/bin/python -m tools.sheets.extract
tools/sheets/.venv/bin/python -m tools.sheets.reconcile
tools/sheets/.venv/bin/python -m tools.sheets.money_check
```

`extract` also stops when one of its three rule files is missing from `private/analysis/`: `label-rules.json`, `daily-unlabelled.md` or `list-flows.json`. Put the file back, because an extraction without it loses labels or counts moves as spending. With no rule files at all, as for a new set of sheets, run it with `--without-rules`.

When a rule in `private/analysis/list-flows.json` names a cell, it also holds the amount of that cell. If a row moved, `extract` stops and names the cell. A new cell rule can be written without its amount: `-m tools.sheets.list_flows` adds it from the last extraction. It needs an extraction that holds the cell, so run `extract` before you write the rule.

The key `spent_cells` in that file names the rows that took money out of a saving to pay for something. `extract` turns each one into a spending of that saving, and the balance of the saving stays the same.

## Credits

Design: based on [Finance Management System - Animated Dashboard UI (Responsive)](https://www.figma.com/community/file/1603017449693839865/finance-management-system-animated-dashboard-ui-responsive) by [Khalil Bhatti](https://www.figma.com/@itskhalil), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The layout, colours and texts are changed for Money Flow; the logo, photos and illustrations are not used.

Icons: Font Awesome Free, CC BY 4.0. Font: Manrope, SIL Open Font License 1.1.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
