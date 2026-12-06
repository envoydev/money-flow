# MoneyFlow

A personal money tracker. The app keeps its data in a SQLite database file on your own disk.

- **Browser:** Chrome or Edge. The app opens and saves the file through the File System Access API, which other browsers do not ship.
- **The file:** you create or open a `.db` file; every change is saved back to it. The app remembers the file and asks for permission again after a reload.
- **One tab at a time:** a second tab that opens the same app shows that the database is open elsewhere and does not write.
- **Sheets analysis:** `tools/sheets` reads the budget workbooks and proposes the ledger schema in `docs/db/schema.sql`; see `docs/db/schema.md`.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 22.3.0.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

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
