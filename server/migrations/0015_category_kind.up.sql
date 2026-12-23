-- The one rule of what a category is; a new rule is a new migration that also builds the column
-- again, because PostgreSQL keeps the stored values when the function changes.
CREATE FUNCTION category_kind(p_name TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT
AS $$
    SELECT CASE
        WHEN p_name IN ('income', 'carry_over', 'mandatory', 'planned', 'subscriptions', 'daily',
                        'personal', 'apartment', 'cash_ledger') THEN 'sheet'
        WHEN p_name = 'pot' OR p_name LIKE 'pot:%' THEN 'pot'
        WHEN p_name LIKE 'savings:%' THEN 'savings'
        ELSE 'custom'
    END
$$;

ALTER TABLE categories
    ADD COLUMN kind TEXT NOT NULL GENERATED ALWAYS AS (category_kind(name)) STORED;
