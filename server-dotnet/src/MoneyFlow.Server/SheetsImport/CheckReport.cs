using System.Globalization;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>What the comparison of an import with its extraction found.</summary>
internal sealed record CheckReport
{
    public required Tally Records { get; init; }

    public required Tally Balances { get; init; }

    public required Tally Flags { get; init; }

    public required IReadOnlyList<Difference> Differences { get; init; }

    public required GroupTotals CategoryTotals { get; init; }

    public required GroupTotals TagTotals { get; init; }

    /// <summary>The records of the two labelled blocks with no label.</summary>
    public required IReadOnlyList<ExtractedRecord> MissingLabels { get; init; }

    /// <summary>The many-item rows that could not be split.</summary>
    public required IReadOnlyList<ExtractedRecord> KeptWhole { get; init; }

    public required IReadOnlyList<string> TagsWithNoRecord { get; init; }

    public required int ClassifiedByYou { get; init; }

    public required int PaidByYou { get; init; }

    /// <summary>Whether the database holds exactly the extraction.</summary>
    public bool Passed =>
        Differences.Count == 0 && CategoryTotals.Differing.Count == 0 && TagTotals.Differing.Count == 0;

    /// <summary>The first line of a failed check: counts only, never a label or an amount.</summary>
    public string FailureSummary =>
        string.Create(
            CultureInfo.InvariantCulture,
            $"check did not pass ({CountOf(RowKind.Record)} records, {CountOf(RowKind.Balance)} balances, "
                + $"{CountOf(RowKind.Flag)} flags, {CategoryTotals.Differing.Count} category totals and "
                + $"{TagTotals.Differing.Count} label totals differ)"
        );

    private int CountOf(RowKind kind) => Differences.Count(difference => difference.Kind == kind);
}

/// <summary>What a difference is about.</summary>
internal enum RowKind
{
    Record = 0,
    Balance = 1,
    Flag = 2,
}

/// <summary>One field of one row that differs.</summary>
/// <param name="Kind">What the row is.</param>
/// <param name="ExtractId">The extraction's id of the row, or of the record of a flag.</param>
/// <param name="Field">The field, or one of the two whole-row differences.</param>
internal sealed record Difference(RowKind Kind, string ExtractId, string Field)
{
    public const string Missing = "missing in database";
    public const string Extra = "only in database";
}

/// <summary>How many rows of one kind there are and how many match.</summary>
internal sealed record Tally(int Expected, int Found, int Matching);

/// <summary>The records of one name, direction and currency.</summary>
internal readonly record struct GroupSum(int Count, long SumMinor);

/// <summary>A group whose records do not add up to the same.</summary>
internal sealed record GroupDifference(
    string Name,
    string Direction,
    string Currency,
    GroupSum Expected,
    GroupSum Found
);
