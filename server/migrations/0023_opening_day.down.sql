-- Without the day every record moves the amount, so the dated ones go first. No record is lost. The
-- next import gives back the amounts of the bank; the counts of the user are lost.
DELETE FROM storage_openings WHERE as_of IS NOT NULL;

ALTER TABLE storage_openings
    DROP CONSTRAINT storage_openings_from_bank_check,
    DROP CONSTRAINT storage_openings_amount_minor_check,
    ADD CONSTRAINT storage_openings_amount_minor_check CHECK (amount_minor <> 0),
    DROP COLUMN from_bank,
    DROP COLUMN as_of;
