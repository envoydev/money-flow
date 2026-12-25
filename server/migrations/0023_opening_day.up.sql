-- The day that a start amount belongs to, so a record from before it is not counted a second time.
-- From the bank it is the money at the end of the day, from the user the money at its start.
-- With no day every record moves it, as before. An empty account has a true amount of 0 on a day.
ALTER TABLE storage_openings
    ADD COLUMN as_of     DATE,
    ADD COLUMN from_bank BOOLEAN NOT NULL DEFAULT FALSE,
    DROP CONSTRAINT storage_openings_amount_minor_check,
    ADD CONSTRAINT storage_openings_amount_minor_check
        CHECK (amount_minor <> 0 OR as_of IS NOT NULL),
    ADD CONSTRAINT storage_openings_from_bank_check
        CHECK (NOT from_bank OR as_of IS NOT NULL);
