using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>What the comparison of the rows of one kind found.</summary>
/// <param name="Tally">How many there are and how many match.</param>
/// <param name="Differences">What differs.</param>
internal sealed record RowComparison(Tally Tally, IReadOnlyList<Difference> Differences)
{
    /// <summary>The fields of a record, in the order of the report.</summary>
    public static readonly IReadOnlyList<string> RecordFields = [.. RecordChecks.Select(check => check.Field)];

    private static IReadOnlyList<(string Field, Func<ImportedRecord, ImportedRecord, bool> Same)> RecordChecks =>
        [
            ("amount", (a, b) => a.AmountMinor == b.AmountMinor),
            ("currency", (a, b) => a.Currency == b.Currency),
            ("date", (a, b) => a.Day == b.Day),
            ("period", (a, b) => (a.PeriodStart, a.PeriodEnd) == (b.PeriodStart, b.PeriodEnd)),
            ("direction", (a, b) => a.Direction == b.Direction),
            ("label", (a, b) => a.Label == b.Label),
            ("category", (a, b) => Fold(a.Category) == Fold(b.Category)),
            ("category kind", (a, b) => a.CategoryKind is null || a.CategoryKind == b.CategoryKind),
            ("tags", (a, b) => a.Tags.Select(Fold).ToHashSet().SetEquals(b.Tags.Select(Fold))),
            ("counted", (a, b) => a.Counted == b.Counted),
        ];

    private static IReadOnlyList<(string Field, Func<ImportedBalance, ImportedBalance, bool> Same)> BalanceChecks =>
        [
            ("amount", (a, b) => a.AmountMinor == b.AmountMinor),
            ("currency", (a, b) => a.Currency == b.Currency),
            ("period", (a, b) => (a.PeriodStart, a.PeriodEnd) == (b.PeriodStart, b.PeriodEnd)),
            ("kind", (a, b) => a.Kind == b.Kind),
            ("label", (a, b) => a.Label == b.Label),
        ];

    /// <summary>Compares the records.</summary>
    /// <param name="expected">The records of the extraction.</param>
    /// <param name="found">The records of the database.</param>
    /// <returns>What differs.</returns>
    public static RowComparison Records(IReadOnlyList<ImportedRecord> expected, IReadOnlyList<ImportedRecord> found) =>
        ById(RowKind.Record, (expected, found), record => record.ExtractId, RecordChecks);

    /// <summary>Compares the balances.</summary>
    /// <param name="expected">The balances of the extraction.</param>
    /// <param name="found">The balances of the database.</param>
    /// <returns>What differs.</returns>
    public static RowComparison Balances(
        IReadOnlyList<ImportedBalance> expected,
        IReadOnlyList<ImportedBalance> found
    ) => ById(RowKind.Balance, (expected, found), balance => balance.ExtractId, BalanceChecks);

    /// <summary>Compares the flags, which have no field of their own.</summary>
    /// <param name="expected">The flags of the extraction.</param>
    /// <param name="found">The flags of the database.</param>
    /// <returns>What differs.</returns>
    public static RowComparison Flags(IReadOnlyList<RecordFlag> expected, IReadOnlyList<RecordFlag> found)
    {
        var (here, there) = (expected.ToHashSet(), found.ToHashSet());
        var missing = expected.Where(flag => !there.Contains(flag)).ToList();
        var extra = found.Where(flag => !here.Contains(flag));

        return new RowComparison(
            new Tally(expected.Count, found.Count, expected.Count - missing.Count),
            [
                .. missing.Select(flag => new Difference(RowKind.Flag, flag.RecordId, Difference.Missing)),
                .. extra.Select(flag => new Difference(RowKind.Flag, flag.RecordId, Difference.Extra)),
            ]
        );
    }

    private static RowComparison ById<T>(
        RowKind kind,
        (IReadOnlyList<T> Expected, IReadOnlyList<T> Found) rows,
        Func<T, string> idOf,
        IReadOnlyList<(string Field, Func<T, T, bool> Same)> checks
    )
    {
        var found = rows.Found.ToDictionary(idOf, StringComparer.Ordinal);
        var expectedIds = rows.Expected.Select(idOf).ToHashSet(StringComparer.Ordinal);
        var perRow = rows.Expected.Select(row => FieldsOf(row).Select(field => new Difference(kind, idOf(row), field)));
        var differing = perRow.Select(fields => fields.ToList()).Where(fields => fields.Count > 0).ToList();
        var extra = rows.Found.Select(idOf).Where(id => !expectedIds.Contains(id));

        return new RowComparison(
            new Tally(rows.Expected.Count, rows.Found.Count, rows.Expected.Count - differing.Count),
            [
                .. differing.SelectMany(fields => fields),
                .. extra.Select(id => new Difference(kind, id, Difference.Extra)),
            ]
        );

        IEnumerable<string> FieldsOf(T row) =>
            found.TryGetValue(idOf(row), out var other)
                ? checks.Where(check => !check.Same(row, other)).Select(check => check.Field)
                : [Difference.Missing];
    }

    private static string Fold(string? name) => WebText.Lower(name ?? string.Empty);
}
