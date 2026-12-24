-- One confirmed email of a user, and beside it one that waits for its link to be opened. Both share
-- the unique index, so two users can never hold the same address in any letter case.
CREATE TABLE user_emails (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id             BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    email               TEXT        NOT NULL CHECK (length(email) BETWEEN 1 AND 254),
    confirmed_at        TIMESTAMPTZ,
    confirm_hash        BYTEA       UNIQUE CHECK (octet_length(confirm_hash) = 32),
    confirm_expires_at  TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT user_emails_confirmed_or_waiting CHECK (
        (confirmed_at IS NULL) = (confirm_hash IS NOT NULL)
        AND (confirm_hash IS NULL) = (confirm_expires_at IS NULL)
    )
);

CREATE UNIQUE INDEX user_emails_email_key ON user_emails (lower(email));
CREATE UNIQUE INDEX user_emails_confirmed_key ON user_emails (user_id) WHERE confirmed_at IS NOT NULL;
CREATE UNIQUE INDEX user_emails_waiting_key ON user_emails (user_id) WHERE confirmed_at IS NULL;
CREATE INDEX user_emails_user_id_idx ON user_emails (user_id);

CREATE TABLE password_resets (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email_id    BIGINT      NOT NULL REFERENCES user_emails (id) ON DELETE CASCADE,
    token_hash  BYTEA       NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    expires_at  TIMESTAMPTZ NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX password_resets_email_id_idx ON password_resets (email_id);
