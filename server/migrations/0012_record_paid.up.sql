-- The day a planned bill was paid; the row keeps its due day in occurred_on, and undo clears this.
ALTER TABLE records
    ADD COLUMN paid_on DATE,
    ADD CONSTRAINT records_paid_check CHECK (paid_on IS NULL OR direction = 'spend');
