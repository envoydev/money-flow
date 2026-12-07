ALTER TABLE source_cells ADD COLUMN item INTEGER NOT NULL DEFAULT 0 CHECK (item >= 0);
ALTER TABLE source_cells DROP CONSTRAINT source_cells_source_file_id_sheet_cell_range_key;
ALTER TABLE source_cells ADD CONSTRAINT source_cells_source_file_id_sheet_cell_range_item_key
    UNIQUE (source_file_id, sheet, cell_range, item);
