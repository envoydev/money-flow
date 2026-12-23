-- Loses every Ukrainian name of a category or a label.
ALTER TABLE tags DROP COLUMN name_uk;
ALTER TABLE categories DROP COLUMN name_uk;
