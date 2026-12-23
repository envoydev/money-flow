-- The bank's own id of the payment that a record was added from; it keeps one payment from being added twice.
ALTER TABLE records
    ADD COLUMN bank_ref TEXT;

CREATE UNIQUE INDEX records_user_bank_ref_key ON records (user_id, bank_ref) WHERE bank_ref IS NOT NULL;
