DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM records WHERE unsettled_cell_id IS NOT NULL) THEN
        RAISE EXCEPTION 'records were made from sheet cells; delete them before going down';
    END IF;
END
$$;

ALTER TABLE records DROP COLUMN unsettled_cell_id;
DROP TABLE unsettled_cells;
DROP TABLE sheet_totals;
