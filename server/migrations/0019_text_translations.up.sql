-- The Ukrainian text that the app shows in place of a stored note or balance name; the stored text
-- never changes, because an import finds a record again by it.
CREATE TABLE text_translations (
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    original    TEXT        NOT NULL CHECK (length(original) BETWEEN 1 AND 500),
    uk          TEXT        NOT NULL CHECK (uk = btrim(uk) AND length(uk) BETWEEN 1 AND 200),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, original)
);
