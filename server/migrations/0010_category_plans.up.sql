-- What a user plans to spend on one category in one month; no row means no plan.
CREATE TABLE category_plans (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    category_id   BIGINT      NOT NULL,
    period_month  DATE        NOT NULL CHECK (extract(DAY FROM period_month) = 1),
    currency      TEXT        NOT NULL REFERENCES currencies (code) ON DELETE RESTRICT,
    amount_minor  BIGINT      NOT NULL CHECK (amount_minor > 0),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, category_id) REFERENCES categories (user_id, id) ON DELETE RESTRICT,
    UNIQUE (user_id, period_month, category_id, currency)
);

CREATE INDEX category_plans_user_category_idx ON category_plans (user_id, category_id);
