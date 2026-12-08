ALTER TABLE users
    ADD COLUMN period_start_day SMALLINT NOT NULL DEFAULT 16 CHECK (period_start_day BETWEEN 1 AND 28);

ALTER TABLE records
    ADD COLUMN user_classified_at TIMESTAMPTZ;

CREATE INDEX records_imported_period_idx ON records (user_id, period_start, period_end)
    WHERE source_cell_id IS NOT NULL;

-- The one period rule: the imported sheet period that holds the day, else one from the user's
-- start day, clamped so it never overlaps an imported period.
CREATE FUNCTION period_for(p_user BIGINT, p_day DATE)
RETURNS TABLE (period_start DATE, period_end DATE)
LANGUAGE sql STABLE
AS $$
    WITH sheet AS (
        SELECT r.period_start AS s, r.period_end AS e
        FROM records AS r
        WHERE r.user_id = p_user
          AND r.source_cell_id IS NOT NULL
          AND r.period_start <= p_day
          AND r.period_end >= p_day
        ORDER BY r.period_start DESC, r.period_end DESC
        LIMIT 1
    ),
    this_month AS (
        SELECT make_date(extract(YEAR FROM p_day)::INT, extract(MONTH FROM p_day)::INT, u.period_start_day) AS s
        FROM users AS u
        WHERE u.id = p_user
    ),
    computed AS (
        SELECT CASE WHEN p_day >= t.s THEN t.s ELSE (t.s - INTERVAL '1 month')::DATE END AS s
        FROM this_month AS t
    )
    SELECT sheet.s, sheet.e
    FROM sheet
    UNION ALL
    SELECT
        greatest(c.s, coalesce((
            SELECT max(r.period_end) + 1
            FROM records AS r
            WHERE r.user_id = p_user AND r.source_cell_id IS NOT NULL AND r.period_end < p_day
        ), c.s)),
        least((c.s + INTERVAL '1 month')::DATE - 1, coalesce((
            SELECT min(r.period_start) - 1
            FROM records AS r
            WHERE r.user_id = p_user AND r.source_cell_id IS NOT NULL AND r.period_start > p_day
        ), (c.s + INTERVAL '1 month')::DATE - 1))
    FROM computed AS c
    WHERE NOT EXISTS (SELECT 1 FROM sheet)
$$;

UPDATE records AS r
SET (period_start, period_end) = (SELECT p.period_start, p.period_end FROM period_for(r.user_id, r.occurred_on) AS p)
WHERE r.source_cell_id IS NULL
  AND r.occurred_on IS NOT NULL;
