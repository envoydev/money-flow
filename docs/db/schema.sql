-- money-flow ledger schema. Open each connection with schema.md's sequence first (foreign_keys is per connection).

CREATE TABLE users (
    id          INTEGER PRIMARY KEY,
    name        TEXT    NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    version     INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE currencies (
    code        TEXT    PRIMARY KEY CHECK (length(code) = 3 AND code = upper(code)),
    exponent    INTEGER NOT NULL CHECK (exponent BETWEEN 0 AND 4),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

INSERT INTO currencies (code, exponent) VALUES ('UAH', 2), ('USD', 2), ('EUR', 2);

CREATE TABLE categories (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    name        TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    version     INTEGER NOT NULL DEFAULT 1,
    UNIQUE (user_id, name),
    UNIQUE (user_id, id)
) STRICT;

CREATE TABLE tags (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    name        TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    version     INTEGER NOT NULL DEFAULT 1,
    UNIQUE (user_id, name),
    UNIQUE (user_id, id)
) STRICT;

CREATE TABLE source_files (
    id            INTEGER PRIMARY KEY,
    path          TEXT    NOT NULL UNIQUE,
    sha256        TEXT    NOT NULL,
    layout_group  TEXT    NOT NULL CHECK (layout_group GLOB 'L[0-9][0-9]'),
    created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE TABLE source_cells (
    id              INTEGER PRIMARY KEY,
    source_file_id  INTEGER NOT NULL REFERENCES source_files (id) ON DELETE RESTRICT,
    sheet           TEXT    NOT NULL,
    cell_range      TEXT    NOT NULL CHECK (cell_range GLOB '[A-Z]*[0-9]*'),
    extract_id      TEXT    NOT NULL UNIQUE,
    kind            TEXT    NOT NULL CHECK (kind IN ('record', 'balance')),
    created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (source_file_id, sheet, cell_range),
    UNIQUE (id, kind)
) STRICT;

CREATE TABLE records (
    id              INTEGER PRIMARY KEY,
    user_id         INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    source_cell_id  INTEGER UNIQUE,
    source_kind     TEXT    NOT NULL DEFAULT 'record' CHECK (source_kind = 'record'),
    occurred_on     TEXT    CHECK (occurred_on IS NULL OR (occurred_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(occurred_on) = occurred_on)),
    period_start    TEXT    NOT NULL CHECK (period_start GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(period_start) = period_start),
    period_end      TEXT    NOT NULL CHECK (period_end GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(period_end) = period_end),
    amount_minor    INTEGER NOT NULL,
    currency        TEXT    NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
    direction       TEXT    NOT NULL CHECK (direction IN ('income', 'spend', 'transfer', 'carry_over', 'planned')),
    label           TEXT,
    category_id     INTEGER,
    created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    version         INTEGER NOT NULL DEFAULT 1,
    UNIQUE (user_id, id),
    CHECK (period_start <= period_end),
    FOREIGN KEY (source_cell_id, source_kind) REFERENCES source_cells (id, kind) ON DELETE RESTRICT,
    FOREIGN KEY (user_id, category_id) REFERENCES categories (user_id, id) ON DELETE RESTRICT
) STRICT;

CREATE TABLE record_tags (
    user_id     INTEGER NOT NULL,
    record_id   INTEGER NOT NULL,
    tag_id      INTEGER NOT NULL,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (record_id, tag_id),
    FOREIGN KEY (user_id, record_id) REFERENCES records (user_id, id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, tag_id) REFERENCES tags (user_id, id) ON DELETE CASCADE
) STRICT;

CREATE TABLE record_flags (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    record_id   INTEGER NOT NULL,
    flag        TEXT    NOT NULL CHECK (length(trim(flag)) > 0),
    resolved_at TEXT    CHECK (resolved_at IS NULL OR resolved_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    version     INTEGER NOT NULL DEFAULT 1,
    UNIQUE (record_id, flag),
    FOREIGN KEY (user_id, record_id) REFERENCES records (user_id, id) ON DELETE CASCADE
) STRICT;

CREATE TABLE balances (
    id              INTEGER PRIMARY KEY,
    user_id         INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    source_cell_id  INTEGER UNIQUE,
    source_kind     TEXT    NOT NULL DEFAULT 'balance' CHECK (source_kind = 'balance'),
    period_start    TEXT    NOT NULL CHECK (period_start GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(period_start) = period_start),
    period_end      TEXT    NOT NULL CHECK (period_end GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(period_end) = period_end),
    kind            TEXT    NOT NULL CHECK (kind IN ('pot', 'on_hand', 'debt', 'debt_i_owe', 'debt_owed_to_me', 'holdings', 'ledger')),
    label           TEXT,
    amount_minor    INTEGER NOT NULL,
    currency        TEXT    NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
    created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    version         INTEGER NOT NULL DEFAULT 1,
    CHECK (period_start <= period_end),
    FOREIGN KEY (source_cell_id, source_kind) REFERENCES source_cells (id, kind) ON DELETE RESTRICT
) STRICT;

CREATE INDEX categories_user_id_idx ON categories (user_id);
CREATE INDEX tags_user_id_idx ON tags (user_id);
CREATE INDEX source_cells_source_file_id_idx ON source_cells (source_file_id);
CREATE INDEX records_user_period_idx ON records (user_id, period_start);
CREATE INDEX records_currency_idx ON records (currency);
CREATE INDEX records_user_category_idx ON records (user_id, category_id);
CREATE INDEX record_tags_user_record_idx ON record_tags (user_id, record_id);
CREATE INDEX record_tags_user_tag_idx ON record_tags (user_id, tag_id);
CREATE INDEX record_flags_user_record_idx ON record_flags (user_id, record_id);
CREATE INDEX balances_user_period_idx ON balances (user_id, period_start);
CREATE INDEX balances_currency_idx ON balances (currency);
