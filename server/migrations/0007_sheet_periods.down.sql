UPDATE records
SET period_start = occurred_on, period_end = occurred_on
WHERE source_cell_id IS NULL
  AND occurred_on IS NOT NULL;

DROP FUNCTION period_for(BIGINT, DATE);
DROP INDEX records_imported_period_idx;
ALTER TABLE records DROP COLUMN user_classified_at;
ALTER TABLE users DROP COLUMN period_start_day;
