-- Fails while one cell holds several items: delete those imported rows first, never silently here.
ALTER TABLE source_cells DROP CONSTRAINT source_cells_source_file_id_sheet_cell_range_item_key;
ALTER TABLE source_cells ADD CONSTRAINT source_cells_source_file_id_sheet_cell_range_key
    UNIQUE (source_file_id, sheet, cell_range);
ALTER TABLE source_cells DROP COLUMN item;
