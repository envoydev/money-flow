using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>The sums of the records by a name, a direction and a currency, on both sides.</summary>
/// <param name="Groups">How many groups the extraction has.</param>
/// <param name="Differing">The groups that differ.</param>
internal sealed record GroupTotals(int Groups, IReadOnlyList<GroupDifference> Differing)
{
    /// <summary>Compares the sums by category.</summary>
    /// <param name="expected">The records of the extraction.</param>
    /// <param name="found">The records of the database.</param>
    /// <returns>The totals.</returns>
    public static GroupTotals ByCategory(IReadOnlyList<ImportedRecord> expected, IReadOnlyList<ImportedRecord> found) =>
        Compare(expected, found, record => [record.Category ?? string.Empty]);

    /// <summary>Compares the sums by label; a record with two labels counts in both.</summary>
    /// <param name="expected">The records of the extraction.</param>
    /// <param name="found">The records of the database.</param>
    /// <returns>The totals.</returns>
    public static GroupTotals ByTag(IReadOnlyList<ImportedRecord> expected, IReadOnlyList<ImportedRecord> found) =>
        Compare(expected, found, record => record.Tags.Distinct(StringComparer.Ordinal));

    private static GroupTotals Compare(
        IReadOnlyList<ImportedRecord> expected,
        IReadOnlyList<ImportedRecord> found,
        Func<ImportedRecord, IEnumerable<string>> namesOf
    )
    {
        var want = SumsOf(expected, namesOf);
        var have = SumsOf(found, namesOf);
        var differing = want
            .Keys.Union(have.Keys)
            .Where(key => want.GetValueOrDefault(key) != have.GetValueOrDefault(key))
            .Select(key => new GroupDifference(
                key.Name,
                key.Direction,
                key.Currency,
                want.GetValueOrDefault(key),
                have.GetValueOrDefault(key)
            ));

        return new GroupTotals(want.Count, [.. differing]);
    }

    private static Dictionary<GroupKey, GroupSum> SumsOf(
        IReadOnlyList<ImportedRecord> records,
        Func<ImportedRecord, IEnumerable<string>> namesOf
    )
    {
        var sums = new Dictionary<GroupKey, GroupSum>();
        foreach (var record in records)
        {
            foreach (var name in namesOf(record))
            {
                var key = new GroupKey(name, ApiJson.Name(record.Direction), record.Currency);
                var sum = sums.GetValueOrDefault(key);
                sums[key] = new GroupSum(sum.Count + 1, sum.SumMinor + record.AmountMinor);
            }
        }

        return sums;
    }

    private readonly record struct GroupKey(string Name, string Direction, string Currency);
}
