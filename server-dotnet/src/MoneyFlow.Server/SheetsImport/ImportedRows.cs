using MoneyFlow.Server.Db;
using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>A record of a sheet as the database has it, or as it must be there.</summary>
internal sealed record ImportedRecord(
    string ExtractId,
    string? Day,
    string PeriodStart,
    string PeriodEnd,
    long AmountMinor,
    string Currency,
    Direction Direction,
    string? Label,
    string? Category,
    CategoryKind? CategoryKind,
    IReadOnlyList<string> Tags,
    bool Counted
)
{
    /// <summary>Whether the user gave it a category, labels or a mark.</summary>
    public bool ClassifiedByYou { get; init; }

    /// <summary>Whether it is a bill that the user paid in the app.</summary>
    public bool PaidByYou { get; init; }
}

/// <summary>A balance of a sheet as the database has it, or as it must be there.</summary>
internal sealed record ImportedBalance(
    string ExtractId,
    string PeriodStart,
    string PeriodEnd,
    long AmountMinor,
    string Currency,
    string Kind,
    string? Label
);

/// <summary>Every row of the sheets that one user has.</summary>
/// <param name="Records">The records.</param>
/// <param name="Balances">The balances.</param>
/// <param name="Flags">The doubts about a record.</param>
/// <param name="TagsWithNoRecord">The labels that no record carries, a label of the app too.</param>
internal sealed record ImportedRows(
    IReadOnlyList<ImportedRecord> Records,
    IReadOnlyList<ImportedBalance> Balances,
    IReadOnlyList<RecordFlag> Flags,
    IReadOnlyList<string> TagsWithNoRecord
)
{
    private const string RecordsSql = """
        SELECT sc.extract_id, r.occurred_on, r.period_start, r.period_end, r.amount_minor, r.currency, r.direction,
               r.label, r.counted, c.name AS category, c.kind,
               ARRAY(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
                      WHERE rt.record_id = r.id ORDER BY t.name) AS tags,
               r.user_classified_at IS NOT NULL AS classified, r.paid_on IS NOT NULL AS paid
          FROM records AS r
          JOIN source_cells AS sc ON sc.id = r.source_cell_id
          LEFT JOIN categories AS c ON c.id = r.category_id
         WHERE r.user_id = $1
         ORDER BY r.id
        """;

    private const string BalancesSql = """
        SELECT sc.extract_id, b.period_start, b.period_end, b.amount_minor, b.currency, b.kind, b.label
          FROM balances AS b
          JOIN source_cells AS sc ON sc.id = b.source_cell_id
         WHERE b.user_id = $1
         ORDER BY b.id
        """;

    private const string FlagsSql = """
        SELECT sc.extract_id, f.flag
          FROM record_flags AS f
          JOIN records AS r ON r.id = f.record_id
          JOIN source_cells AS sc ON sc.id = r.source_cell_id
         WHERE r.user_id = $1
         ORDER BY f.record_id, f.flag
        """;

    private const string UnusedTagsSql = """
        SELECT t.name FROM tags AS t
         WHERE t.user_id = $1 AND NOT EXISTS (SELECT 1 FROM record_tags AS rt WHERE rt.tag_id = t.id)
         ORDER BY t.name
        """;

    /// <summary>Reads the rows of the user.</summary>
    /// <param name="scope">The user and the transaction.</param>
    /// <returns>The rows.</returns>
    public static async Task<ImportedRows> ReadAsync(ImportScope scope) =>
        new(
            await scope.QueryAsync(RecordsSql, ReadRecord),
            await scope.QueryAsync(BalancesSql, ReadBalance),
            await scope.QueryAsync(FlagsSql, row => new RecordFlag(row.Text("extract_id"), row.Text("flag"))),
            await scope.QueryAsync(UnusedTagsSql, row => row.Text("name"))
        );

    private static ImportedRecord ReadRecord(SqlRow row) =>
        new(
            row.Text("extract_id"),
            row.DayOrNull("occurred_on"),
            row.Day("period_start"),
            row.Day("period_end"),
            row.Number("amount_minor"),
            row.Text("currency"),
            Directions.Parse(row.Text("direction")),
            row.TextOrNull("label"),
            row.TextOrNull("category"),
            CategoryKinds.ParseOrNull(row.TextOrNull("kind")),
            row.Texts("tags"),
            row.Flag("counted")
        )
        {
            ClassifiedByYou = row.Flag("classified"),
            PaidByYou = row.Flag("paid"),
        };

    private static ImportedBalance ReadBalance(SqlRow row) =>
        new(
            row.Text("extract_id"),
            row.Day("period_start"),
            row.Day("period_end"),
            row.Number("amount_minor"),
            row.Text("currency"),
            row.Text("kind"),
            row.TextOrNull("label")
        );
}
