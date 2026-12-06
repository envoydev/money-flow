# MoneyFlow

A personal money tracker for one household. The Angular app talks to a Node HTTPS API in `server/`, which keeps the data in one PostgreSQL database in a Docker container on the home Mac. At most 2 users; accounts are created from the command line.

- **Sheets analysis:** `tools/sheets` reads the budget workbooks and proposes the ledger schema in `docs/db/schema.sql`; see `docs/db/schema.md`.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 22.3.0.

## Running it at home

You need Docker Desktop. From the repository root:

```bash
bash docker/make-secrets.sh
bash docker/make-certs.sh
docker volume create home-postgres-data
docker compose up -d --build
curl --cacert secrets/tls/ca.crt https://localhost:8443/api/health
```

The health check answers `{"status":"ok"}`. Both scripts write only git-ignored files under `secrets/` and never overwrite an existing secret. `make-certs.sh` puts `localhost`, `127.0.0.1`, the Mac's `.local` name and its current LAN address into the server certificate; when the LAN address changes, run it again and then `docker compose restart money-flow`.

Create each user (the command asks for the password twice; at least 12 characters):

```bash
docker compose exec -it money-flow npm run user:add -- <username>
```

Then open `https://localhost:8443` on the Mac, or `https://<mac-name>.local:8443` on a phone in the same network.

### Trusting the home certificate

The server certificate is signed by the home CA in `secrets/tls/ca.crt`. Trust that file once per device; never copy `secrets/tls/ca.key` anywhere.

- **Mac:** open `secrets/tls/ca.crt` in Keychain Access, add it to the login keychain, then set it to 'Always Trust'.
- **iPhone:** send `ca.crt` to the phone, install the profile in Settings, then turn on full trust for it in Settings > General > About > Certificate Trust Settings.
- **Android:** install `ca.crt` from Settings > Security > Encryption & credentials > Install a certificate > CA certificate.

### Keeping the data safe

- `docker compose down` keeps the data; the database lives in the external volume `home-postgres-data`. Never run `docker compose down -v` or remove that volume.
- Before a rebuild that may change the schema, take a dump and keep the old image. The dump holds all your records, so it goes outside the repository:

```bash
mkdir -p ~/money-flow-backups
docker compose exec -T postgres pg_dump -U postgres money_flow > ~/money-flow-backups/money_flow-$(date +%F).sql
docker tag money-flow:local money-flow:prev
```

- If the first database start failed half way, the `money_flow` role may be missing while PostgreSQL reports healthy. Rerun the init script by hand: `docker compose exec postgres bash /docker-entrypoint-initdb.d/10-money-flow.sh`.

## Development server

Start the home stack first (the API), then the Angular dev server:

```bash
npm start
```

Open `http://localhost:4200/`. The dev server sends `/api` to `https://localhost:8443` and reloads the app whenever you change a source file.

## Server tests

The server tests need the test container `money-flow-pg-test` on `127.0.0.1:55432` and a git-ignored `server/.env.test` naming it. They drop and re-create only the `money_flow_test` database:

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

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
