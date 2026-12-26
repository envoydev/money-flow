namespace MoneyFlow.Server.SheetsImport;

/// <summary>The cells of the sheets that gave no record, which the user settles in the app.</summary>
internal static class SheetCells
{
    private const string Gone = """
        NOT EXISTS (SELECT 1 FROM unnest($2::text[], $3::text[], $4::text[]) AS k (file, sheet, cell_range)
                     WHERE (k.file, k.sheet, k.cell_range) = (u.file, u.sheet, u.cell_range))
        """;

    private const string Open = """
        u.dismissed_at IS NULL AND NOT EXISTS (SELECT 1 FROM records AS r WHERE r.unsettled_cell_id = u.id)
        """;

    /// <summary>Saves the cells; one that is settled already stays settled.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="extraction">The extraction.</param>
    /// <returns>The counts.</returns>
    public static async Task<CellCounts> LoadAsync(ImportScope scope, Extraction extraction)
    {
        var cells = extraction.Skipped;
        var reopened = await FollowAsync(scope, cells);
        await SaveAsync(scope, cells, PeriodsByFile(extraction.Records));
        var files = cells.Select(cell => cell.File);
        var sheets = cells.Select(cell => cell.Sheet);
        var ranges = cells.Select(cell => cell.Range);
        await scope.ExecuteAsync(
            $"DELETE FROM unsettled_cells AS u WHERE u.user_id = $1 AND {Open} AND {Gone}",
            files,
            sheets,
            ranges
        );
        var counts = await scope.QueryAsync(
            $"""
            SELECT count(*) FILTER (WHERE {Open}) AS open, count(*) FILTER (WHERE {Gone}) AS settled_gone
              FROM unsettled_cells AS u WHERE u.user_id = $1
            """,
            row => (Open: (int)row.Number("open"), Gone: (int)row.Number("settled_gone")),
            files,
            sheets,
            ranges
        );

        return new CellCounts(counts[0].Open, counts[0].Gone, reopened);
    }

    /// <summary>Gives each stored cell its new address and removes those that lost theirs.</summary>
    /// <returns>How many of the removed ones were settled.</returns>
    private static async Task<int> FollowAsync(ImportScope scope, IReadOnlyList<SkippedCell> cells)
    {
        var stored = await scope.QueryAsync(
            """
            SELECT u.id, u.file, u.sheet, u.cell_range, u.seen,
                   u.dismissed_at IS NOT NULL
                     OR EXISTS (SELECT 1 FROM records AS r WHERE r.unsettled_cell_id = u.id) AS settled
              FROM unsettled_cells AS u WHERE u.user_id = $1
            """,
            row => new StoredCell(row.Number("id"), LastImport.CellOf(row), row.Flag("settled"))
        );
        var placed = CellPlacer.Place(stored, [.. cells.Select(ToUnread)]);
        await scope.ExecuteAsync(
            "DELETE FROM unsettled_cells WHERE user_id = $1 AND id = ANY($2::bigint[])",
            placed.Displaced
        );
        await MoveAsync(scope, placed.Moved);

        return stored.Count(cell => cell.Settled && placed.Displaced.Contains(cell.Id));
    }

    /// <summary>Two steps, because a cell can move to the address that the next one is about to leave.</summary>
    private static async Task MoveAsync(ImportScope scope, IReadOnlyDictionary<long, string> moved)
    {
        await scope.ExecuteAsync(
            """
            UPDATE unsettled_cells SET cell_range = 'moving ' || id
             WHERE user_id = $1 AND id = ANY($2::bigint[])
            """,
            moved.Keys
        );
        await scope.ExecuteAsync(
            """
            UPDATE unsettled_cells AS u SET cell_range = m.cell_range
              FROM unnest($2::bigint[], $3::text[]) AS m (id, cell_range)
             WHERE u.user_id = $1 AND u.id = m.id
            """,
            moved.Keys,
            moved.Values
        );
    }

    private static Task<int> SaveAsync(
        ImportScope scope,
        IReadOnlyList<SkippedCell> cells,
        IReadOnlyDictionary<string, (string Start, string End)> periods
    )
    {
        var rows = cells.Select(cell => (Cell: cell, Period: PeriodOf(periods, cell.File))).ToList();

        return scope.ExecuteAsync(
            """
            INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question, period_start, period_end)
            SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::date[], $8::date[])
            ON CONFLICT (user_id, file, sheet, cell_range) DO UPDATE
              SET seen = EXCLUDED.seen, question = EXCLUDED.question, period_start = EXCLUDED.period_start,
                  period_end = EXCLUDED.period_end, updated_at = now()
            """,
            rows.Select(row => row.Cell.File),
            rows.Select(row => row.Cell.Sheet),
            rows.Select(row => row.Cell.Range),
            rows.Select(row => row.Cell.Seen),
            rows.Select(row => row.Cell.Question),
            rows.Select(row => row.Period?.Start),
            rows.Select(row => row.Period?.End)
        );
    }

    private static (string Start, string End)? PeriodOf(
        IReadOnlyDictionary<string, (string Start, string End)> periods,
        string file
    ) => periods.TryGetValue(file, out var period) ? period : null;

    /// <summary>The period of most records of each workbook; the earliest one of two that are equal.</summary>
    private static Dictionary<string, (string Start, string End)> PeriodsByFile(
        IReadOnlyList<ExtractedRecord> records
    ) =>
        records
            .GroupBy(record => record.Source.File, StringComparer.Ordinal)
            .ToDictionary(
                file => file.Key,
                file =>
                    file.CountBy(record => (record.PeriodStart, record.PeriodEnd))
                        .OrderByDescending(period => period.Value)
                        .ThenBy(period => period.Key.PeriodStart, StringComparer.Ordinal)
                        .First()
                        .Key,
                StringComparer.Ordinal
            );

    private static UnreadCell ToUnread(SkippedCell cell) => new(cell.File, cell.Sheet, cell.Range, cell.Seen);
}
