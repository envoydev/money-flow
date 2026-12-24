-- Without the basis every account moves its balance, so the filled-in ones go first. The next import
-- gives back what it named; the accounts that the user chose later are lost.
UPDATE records SET storage_id = NULL, storage_basis = NULL
 WHERE storage_basis IN ('bank', 'guess', 'chosen');

ALTER TABLE records DROP COLUMN storage_basis;
ALTER TABLE storages DROP COLUMN bank_key;
