-- The saving that paid a spend. It stands beside the category, which says what the money was for.
ALTER TABLE records
    ADD COLUMN saving_id BIGINT,
    ADD CONSTRAINT records_saving_fkey
        FOREIGN KEY (user_id, saving_id) REFERENCES categories (user_id, id) ON DELETE RESTRICT,
    ADD CONSTRAINT records_saving_check
        CHECK (saving_id IS NULL OR (direction = 'spend' AND storage_id IS NULL));

CREATE INDEX records_user_saving_idx ON records (user_id, saving_id) WHERE saving_id IS NOT NULL;
