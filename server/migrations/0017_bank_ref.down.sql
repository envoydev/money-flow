-- Loses which records came from the bank: the records stay, and bank:add would add their payments again.
ALTER TABLE records DROP COLUMN bank_ref;
