-- PostgreSQL port of docs/db/schema.sql (tables and indexes; 0003 owns the currency rows).

CREATE TABLE users (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name        TEXT        NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    version     BIGINT      NOT NULL DEFAULT 1
);

CREATE TABLE currencies (
    code        TEXT        PRIMARY KEY CHECK (length(code) = 3 AND code = upper(code)),
    exponent    BIGINT      NOT NULL CHECK (exponent BETWEEN 0 AND 4),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE categories (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    name        TEXT        NOT NULL CHECK (length(trim(name)) > 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    version     BIGINT      NOT NULL DEFAULT 1,
    UNIQUE (user_id, name),
    UNIQUE (user_id, id)
);

CREATE TABLE tags (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    name        TEXT        NOT NULL CHECK (length(trim(name)) > 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    version     BIGINT      NOT NULL DEFAULT 1,
    UNIQUE (user_id, name),
    UNIQUE (user_id, id)
);

CREATE TABLE source_files (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    path          TEXT        NOT NULL UNIQUE,
    sha256        TEXT        NOT NULL,
    layout_group  TEXT        NOT NULL CHECK (layout_group ~ '^L[0-9]{2}$'),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE source_cells (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_file_id  BIGINT      NOT NULL REFERENCES source_files (id) ON DELETE RESTRICT,
    sheet           TEXT        NOT NULL,
    cell_range      TEXT        NOT NULL CHECK (cell_range ~ '^[A-Z].*[0-9]'),
    extract_id      TEXT        NOT NULL UNIQUE,
    kind            TEXT        NOT NULL CHECK (kind IN ('record', 'balance')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_file_id, sheet, cell_range),
    UNIQUE (id, kind)
);

CREATE TABLE records (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    source_cell_id  BIGINT      UNIQUE,
    source_kind     TEXT        NOT NULL DEFAULT 'record' CHECK (source_kind = 'record'),
    occurred_on     DATE,
    period_start    DATE        NOT NULL,
    period_end      DATE        NOT NULL,
    amount_minor    BIGINT      NOT NULL,
    currency        TEXT        NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
    direction       TEXT        NOT NULL CHECK (direction IN ('income', 'spend', 'transfer', 'carry_over', 'planned')),
    label           TEXT,
    category_id     BIGINT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    version         BIGINT      NOT NULL DEFAULT 1,
    UNIQUE (user_id, id),
    CHECK (period_start <= period_end),
    FOREIGN KEY (source_cell_id, source_kind) REFERENCES source_cells (id, kind) ON DELETE RESTRICT,
    FOREIGN KEY (user_id, category_id) REFERENCES categories (user_id, id) ON DELETE RESTRICT
);

CREATE TABLE record_tags (
    user_id     BIGINT      NOT NULL,
    record_id   BIGINT      NOT NULL,
    tag_id      BIGINT      NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (record_id, tag_id),
    FOREIGN KEY (user_id, record_id) REFERENCES records (user_id, id) ON DELETE CASCADE,
    FOREIGN KEY (user_id, tag_id) REFERENCES tags (user_id, id) ON DELETE CASCADE
);

CREATE TABLE record_flags (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL,
    record_id   BIGINT      NOT NULL,
    flag        TEXT        NOT NULL CHECK (length(trim(flag)) > 0),
    resolved_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    version     BIGINT      NOT NULL DEFAULT 1,
    UNIQUE (record_id, flag),
    FOREIGN KEY (user_id, record_id) REFERENCES records (user_id, id) ON DELETE CASCADE
);

CREATE TABLE balances (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    source_cell_id  BIGINT      UNIQUE,
    source_kind     TEXT        NOT NULL DEFAULT 'balance' CHECK (source_kind = 'balance'),
    period_start    DATE        NOT NULL,
    period_end      DATE        NOT NULL,
    kind            TEXT        NOT NULL CHECK (kind IN ('pot', 'on_hand', 'debt', 'debt_i_owe', 'debt_owed_to_me', 'holdings', 'ledger')),
    label           TEXT,
    amount_minor    BIGINT      NOT NULL,
    currency        TEXT        NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    version         BIGINT      NOT NULL DEFAULT 1,
    CHECK (period_start <= period_end),
    FOREIGN KEY (source_cell_id, source_kind) REFERENCES source_cells (id, kind) ON DELETE RESTRICT
);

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
