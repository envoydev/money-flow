-- Who named the account of a record. NULL is the user, when the record was added or paid in the app,
-- and only that account moves its balance. 'bank' and 'guess' come from the import, proven or probable;
-- 'chosen' and 'cleared' are the user's later word on a record that the import or the bank brought.
ALTER TABLE records
    ADD COLUMN storage_basis TEXT,
    ADD CONSTRAINT records_storage_basis_check
        CHECK (storage_basis IS NULL
               OR (storage_basis IN ('bank', 'guess', 'chosen') AND storage_id IS NOT NULL)
               OR (storage_basis = 'cleared' AND storage_id IS NULL));

-- The bank's own key of an account, by which an import finds it again after a rename.
ALTER TABLE storages
    ADD COLUMN bank_key TEXT CHECK (length(trim(bank_key)) BETWEEN 1 AND 100),
    ADD CONSTRAINT storages_user_bank_key_key UNIQUE (user_id, bank_key);
