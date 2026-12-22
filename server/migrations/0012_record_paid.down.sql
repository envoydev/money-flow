-- Loses the payments: each bill marked as paid is planned again, and its day and account are gone.
UPDATE records
SET direction = 'planned',
    storage_id = NULL,
    paid_on = NULL
WHERE paid_on IS NOT NULL;

ALTER TABLE records
    DROP CONSTRAINT records_paid_check,
    DROP COLUMN paid_on;
