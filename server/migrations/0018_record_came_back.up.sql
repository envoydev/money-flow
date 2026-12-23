-- Money that went out and came back, or the other way round: neither spending nor income, so it never counts.
ALTER TABLE records
    ADD COLUMN came_back BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT records_came_back_not_counted_check CHECK (NOT (came_back AND counted));
