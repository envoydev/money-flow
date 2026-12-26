using MoneyFlow.Server.Db;
using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>What the last import of a user left, read before the next one replaces it.</summary>
/// <param name="Records">Its records.</param>
/// <param name="Marked">Those that the user classified, paid, paid from a saving or gave an account.</param>
/// <param name="Unread">The cells that gave no record.</param>
/// <param name="Added">The records that the user added for such a cell.</param>
/// <param name="FromBank">The records that came from the bank.</param>
internal sealed record LastImport(
    IReadOnlyList<SheetRecord> Records,
    IReadOnlyList<MarkedRecord> Marked,
    IReadOnlyList<UnreadCell> Unread,
    IReadOnlyList<CellRecord> Added,
    IReadOnlyList<BankRecord> FromBank
)
{
    /// <summary>Reads the last import.</summary>
    /// <param name="scope">The import.</param>
    /// <returns>What it left; empty lists for a first import.</returns>
    public static async Task<LastImport> ReadAsync(ImportScope scope)
    {
        var rows = await ReadRowsAsync(scope);

        return new LastImport(
            [.. rows.Select(row => row.Record.Row)],
            [.. rows.Where(row => row.IsMarked).Select(row => row.Record)],
            await scope.QueryAsync(
                "SELECT file, sheet, cell_range, seen FROM unsettled_cells WHERE user_id = $1",
                CellOf
            ),
            await ReadAddedAsync(scope),
            await ReadFromBankAsync(scope)
        );
    }

    /// <summary>Reads the cell of a row with `file`, `sheet`, `cell_range` and `seen`.</summary>
    /// <param name="row">The row.</param>
    /// <returns>The cell.</returns>
    public static UnreadCell CellOf(SqlRow row) =>
        new(row.Text("file"), row.Text("sheet"), row.Text("cell_range"), row.TextOrNull("seen"));

    private static Task<IReadOnlyList<(MarkedRecord Record, bool IsMarked)>> ReadRowsAsync(ImportScope scope) =>
        scope.QueryAsync(
            """
            SELECT r.id, c.extract_id, f.path AS file, c.sheet, c.cell_range, r.occurred_on,
                   r.period_start, r.period_end, r.amount_minor, r.currency, r.label,
                   CASE WHEN r.paid_on IS NULL THEN r.direction ELSE 'planned' END AS direction,
                   r.user_classified_at IS NOT NULL OR r.paid_on IS NOT NULL
                     OR (r.saving_id IS NOT NULL AND r.saving_id IS DISTINCT FROM r.category_id)
                     OR coalesce(r.storage_basis IN ('chosen', 'cleared'), false) AS is_marked
              FROM records AS r
              JOIN source_cells AS c ON c.id = r.source_cell_id
              JOIN source_files AS f ON f.id = c.source_file_id
             WHERE r.user_id = $1
             ORDER BY r.id
            """,
            row => (new MarkedRecord(row.Number("id"), RecordOf(row)), row.Flag("is_marked"))
        );

    private static SheetRecord RecordOf(SqlRow row) =>
        new(
            row.Text("extract_id"),
            row.Text("file"),
            row.Text("sheet"),
            row.Text("cell_range"),
            row.DayOrNull("occurred_on"),
            row.Day("period_start"),
            row.Day("period_end"),
            row.Number("amount_minor"),
            row.Text("currency"),
            row.TextOrNull("label"),
            Directions.Parse(row.Text("direction"))
        );

    private static Task<IReadOnlyList<CellRecord>> ReadAddedAsync(ImportScope scope) =>
        scope.QueryAsync(
            """
            SELECT r.id, u.file, u.sheet, u.cell_range, u.seen, r.amount_minor, r.currency
              FROM records AS r
              JOIN unsettled_cells AS u ON u.id = r.unsettled_cell_id AND u.user_id = r.user_id
             WHERE r.user_id = $1
             ORDER BY r.id
            """,
            row => new CellRecord(row.Number("id"), CellOf(row), row.Number("amount_minor"), row.Text("currency"))
        );

    private static Task<IReadOnlyList<BankRecord>> ReadFromBankAsync(ImportScope scope) =>
        scope.QueryAsync(
            """
            SELECT id, occurred_on, amount_minor, currency, direction
              FROM records
             WHERE user_id = $1 AND bank_ref IS NOT NULL AND occurred_on IS NOT NULL
             ORDER BY id
            """,
            row => new BankRecord(
                row.Number("id"),
                row.Day("occurred_on"),
                row.Number("amount_minor"),
                row.Text("currency"),
                Directions.Parse(row.Text("direction"))
            )
        );
}
