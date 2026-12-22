-- The key of the icon a user picked for a category; NULL shows the default one.
ALTER TABLE categories
    ADD COLUMN icon TEXT CHECK (length(icon) <= 40 AND icon ~ '^[a-z-]+$');
