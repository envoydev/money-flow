-- Whether a record enters the totals. Money that only moves between the user's own places does not:
-- a savings row whose workbook checkbox is off, and both legs of a move.
ALTER TABLE records
    ADD COLUMN counted BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE records AS r
SET counted = FALSE
WHERE r.move_id IS NOT NULL
   OR EXISTS (
        SELECT 1
        FROM record_tags AS rt
        JOIN tags AS t ON t.user_id = rt.user_id AND t.id = rt.tag_id
        WHERE rt.record_id = r.id AND lower(t.name) = 'not_counted'
   );
