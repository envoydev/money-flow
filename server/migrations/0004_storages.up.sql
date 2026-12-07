CREATE TABLE storages (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    name        TEXT        NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
    kind        TEXT        NOT NULL CHECK (kind IN ('wallet', 'bank_account', 'vault', 'home_savings', 'savings', 'other')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    version     BIGINT      NOT NULL DEFAULT 1,
    UNIQUE (user_id, name),
    UNIQUE (user_id, id)
);

CREATE TABLE storage_openings (
    user_id      BIGINT      NOT NULL,
    storage_id   BIGINT      NOT NULL,
    currency     TEXT        NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
    amount_minor BIGINT      NOT NULL CHECK (amount_minor <> 0),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (storage_id, currency),
    FOREIGN KEY (user_id, storage_id) REFERENCES storages (user_id, id) ON DELETE CASCADE
);

CREATE TABLE moves (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, id)
);

ALTER TABLE records
    ADD COLUMN storage_id BIGINT,
    ADD COLUMN move_id    BIGINT,
    ADD CONSTRAINT records_storage_fkey
        FOREIGN KEY (user_id, storage_id) REFERENCES storages (user_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT records_move_fkey
        FOREIGN KEY (user_id, move_id) REFERENCES moves (user_id, id) ON DELETE CASCADE,
    ADD CONSTRAINT records_storage_direction_check
        CHECK (storage_id IS NULL OR direction IN ('income', 'spend', 'transfer')),
    ADD CONSTRAINT records_move_check
        CHECK (move_id IS NULL OR (direction = 'transfer' AND storage_id IS NOT NULL));

CREATE INDEX storages_user_id_idx ON storages (user_id);
CREATE INDEX storage_openings_user_storage_idx ON storage_openings (user_id, storage_id);
CREATE INDEX storage_openings_currency_idx ON storage_openings (currency);
CREATE INDEX moves_user_id_idx ON moves (user_id);
CREATE INDEX records_user_storage_idx ON records (user_id, storage_id);
CREATE INDEX records_user_move_idx ON records (user_id, move_id);
