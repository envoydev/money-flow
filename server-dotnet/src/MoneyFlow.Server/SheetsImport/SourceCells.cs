namespace MoneyFlow.Server.SheetsImport;

/// <summary>The cells of the workbooks, which link each imported record and balance to its place.</summary>
/// <param name="ByExtractId">The ids of the cells by the extraction's id.</param>
internal sealed record SourceCells(IReadOnlyDictionary<string, long> ByExtractId)
{
    /// <summary>Tells whether another user has a cell of these sheets; workbooks have no user of their own.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="extraction">The sheets.</param>
    /// <returns>True when another user has one.</returns>
    public static async Task<bool> ClaimedByAnotherAsync(ImportScope scope, Extraction extraction)
    {
        var rows = await scope.QueryAsync(
            """
            SELECT 1 FROM source_cells c
             WHERE c.extract_id = ANY($2::text[])
               AND (EXISTS (SELECT 1 FROM records r WHERE r.source_cell_id = c.id AND r.user_id <> $1)
                 OR EXISTS (SELECT 1 FROM balances b WHERE b.source_cell_id = c.id AND b.user_id <> $1))
             LIMIT 1
            """,
            _ => true,
            extraction.Records.Select(record => record.Id).Concat(extraction.Balances.Select(balance => balance.Id))
        );

        return rows.Count > 0;
    }

    /// <summary>Removes the rows of the last import; a record that was typed in the app has no cell, so it stays.</summary>
    /// <param name="scope">The import.</param>
    /// <returns>A task.</returns>
    public static async Task RemoveImportedAsync(ImportScope scope)
    {
        await scope.ExecuteAsync("DELETE FROM records WHERE user_id = $1 AND source_cell_id IS NOT NULL");
        await scope.ExecuteAsync("DELETE FROM balances WHERE user_id = $1 AND source_cell_id IS NOT NULL");
        await scope.Session.ExecuteAsync(
            """
            DELETE FROM source_cells c
             WHERE NOT EXISTS (SELECT 1 FROM records r WHERE r.source_cell_id = c.id)
               AND NOT EXISTS (SELECT 1 FROM balances b WHERE b.source_cell_id = c.id)
            """
        );
        await scope.Session.ExecuteAsync(
            """
            DELETE FROM source_files f
             WHERE NOT EXISTS (SELECT 1 FROM source_cells c WHERE c.source_file_id = f.id)
            """
        );
    }

    /// <summary>Saves the workbooks and the cells of an extraction.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="extraction">The extraction.</param>
    /// <returns>The cells.</returns>
    public static async Task<SourceCells> SaveAsync(ImportScope scope, Extraction extraction)
    {
        var files = await SaveFilesAsync(scope, extraction.Files);
        var cells = extraction
            .Records.Select(record => (record.Id, record.Source, Kind: "record"))
            .Concat(extraction.Balances.Select(balance => (balance.Id, balance.Source, Kind: "balance")))
            .ToList();
        var rows = await scope.Session.QueryAsync(
            """
            INSERT INTO source_cells (source_file_id, sheet, cell_range, item, extract_id, kind)
            SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[], $4::int[], $5::text[], $6::text[])
            RETURNING id, extract_id
            """,
            row => (Id: row.Number("id"), ExtractId: row.Text("extract_id")),
            cells.Select(cell => Tracked.Find(files, cell.Source.File, "a source file")),
            cells.Select(cell => cell.Source.Sheet),
            cells.Select(cell => cell.Source.Range),
            cells.Select(cell => cell.Source.Item),
            cells.Select(cell => cell.Id),
            cells.Select(cell => cell.Kind)
        );

        return new SourceCells(rows.ToDictionary(row => row.ExtractId, row => row.Id, StringComparer.Ordinal));
    }

    private static async Task<IReadOnlyDictionary<string, long>> SaveFilesAsync(
        ImportScope scope,
        IReadOnlyList<SourceFile> files
    )
    {
        var rows = await scope.Session.QueryAsync(
            """
            INSERT INTO source_files (path, sha256, layout_group)
            SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
            ON CONFLICT (path) DO UPDATE
              SET sha256 = EXCLUDED.sha256, layout_group = EXCLUDED.layout_group, updated_at = now()
            RETURNING id, path
            """,
            row => (Id: row.Number("id"), Path: row.Text("path")),
            files.Select(file => file.Path),
            files.Select(file => file.Sha256),
            files.Select(file => file.LayoutGroup)
        );

        return rows.ToDictionary(row => row.Path, row => row.Id, StringComparer.Ordinal);
    }
}
