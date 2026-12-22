-- What a user wants to have saved in one savings category, and by when; no row means no goal.
CREATE TABLE savings_goals (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    category_id   BIGINT      NOT NULL,
    currency      TEXT        NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
    target_minor  BIGINT      NOT NULL CHECK (target_minor > 0),
    due_on        DATE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, category_id) REFERENCES categories (user_id, id) ON DELETE RESTRICT,
    UNIQUE (user_id, category_id, currency)
);
