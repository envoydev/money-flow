-- Each workbook total's verdict from tools/sheets/reconcile.py; the import replaces them whole.
CREATE TABLE sheet_totals (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    file        TEXT        NOT NULL,
    sheet       TEXT        NOT NULL,
    cell        TEXT        NOT NULL,
    status      TEXT        NOT NULL CHECK (status IN ('pass', 'fail', 'unverifiable')),
    cached      TEXT,
    expected    TEXT,
    difference  TEXT,
    left_out    INT         NOT NULL DEFAULT 0 CHECK (left_out >= 0),
    reason      TEXT        NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, file, sheet, cell)
);

-- A sheet cell the import could not turn into a record. It is recorded when a record points at
-- it, dismissed when dismissed_at is set, else open.
CREATE TABLE unsettled_cells (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    file          TEXT        NOT NULL,
    sheet         TEXT        NOT NULL,
    cell_range    TEXT        NOT NULL,
    seen          TEXT,
    question      TEXT        NOT NULL,
    period_start  DATE,
    period_end    DATE,
    dismissed_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, file, sheet, cell_range),
    UNIQUE (user_id, id),
    CHECK ((period_start IS NULL) = (period_end IS NULL)),
    CHECK (period_start <= period_end)
);

ALTER TABLE records
    ADD COLUMN unsettled_cell_id BIGINT UNIQUE,
    ADD FOREIGN KEY (user_id, unsettled_cell_id) REFERENCES unsettled_cells (user_id, id)
        ON DELETE SET NULL (unsettled_cell_id);
