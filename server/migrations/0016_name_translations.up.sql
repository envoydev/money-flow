-- The Ukrainian text of a name; NULL shows the name itself. The name stays the key.
ALTER TABLE categories
    ADD COLUMN name_uk TEXT CHECK (name_uk = btrim(name_uk) AND length(name_uk) BETWEEN 1 AND 60);

ALTER TABLE tags
    ADD COLUMN name_uk TEXT CHECK (name_uk = btrim(name_uk) AND length(name_uk) BETWEEN 1 AND 60);
