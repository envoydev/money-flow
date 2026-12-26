using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Compares the rows of the database with the extraction they came from, field by field.</summary>
internal static class ImportComparison
{
    /// <summary>The flag that `tools/sheets/split_items.py` puts on a many-item row it could not split.</summary>
    public const string KeptWhole = "a many-item row whose items do not add up to its amount";

    /// <summary>The blocks that `tools/sheets` labels: every record there should carry a label.</summary>
    private static readonly string[] LabelledCategories = ["daily", "mandatory"];

    /// <summary>Compares an import.</summary>
    /// <param name="extraction">The extraction.</param>
    /// <param name="imported">The rows of the database.</param>
    /// <param name="exponents">The decimals of the currencies.</param>
    /// <returns>What differs.</returns>
    public static CheckReport Of(Extraction extraction, ImportedRows imported, CurrencyExponents exponents)
    {
        var expected = ExpectedRows.Of(extraction, exponents);
        var sheet = expected.Records.ToDictionary(record => record.ExtractId, StringComparer.Ordinal);
        var asSheet = imported.Records.Select(record => AsSheet(record, sheet)).ToList();
        var records = RowComparison.Records(expected.Records, asSheet);
        var balances = RowComparison.Balances(expected.Balances, imported.Balances);
        var flags = RowComparison.Flags(expected.Flags, imported.Flags);

        return new CheckReport
        {
            Records = records.Tally,
            Balances = balances.Tally,
            Flags = flags.Tally,
            Differences = [.. records.Differences, .. balances.Differences, .. flags.Differences],
            CategoryTotals = GroupTotals.ByCategory(expected.Records, asSheet),
            TagTotals = GroupTotals.ByTag(expected.Records, asSheet),
            MissingLabels = [.. extraction.Records.Where(HasNoLabel)],
            KeptWhole = KeptWholeOf(extraction),
            TagsWithNoRecord = imported.TagsWithNoRecord,
            ClassifiedByYou = imported.Records.Count(record => record.ClassifiedByYou),
            PaidByYou = imported.Records.Count(record => record.PaidByYou),
        };
    }

    /// <summary>
    /// Takes back what the user did to a record in the app: a classified one gets the category, the labels and the mark
    /// of the sheet, and a paid bill is planned again.
    /// </summary>
    private static ImportedRecord AsSheet(ImportedRecord found, Dictionary<string, ImportedRecord> sheet)
    {
        var record = found.PaidByYou ? found with { Direction = Records.Direction.Planned } : found;
        if (!sheet.TryGetValue(record.ExtractId, out var expected))
        {
            return record;
        }

        return record.ClassifiedByYou
            ? record with
            {
                Category = expected.Category,
                CategoryKind = expected.CategoryKind,
                Tags = expected.Tags,
                Counted = expected.Counted,
            }
            : InSheetSpelling(record, expected);
    }

    /// <summary>The database keeps one spelling per name; one that differs only in case reads as the sheet's.</summary>
    private static ImportedRecord InSheetSpelling(ImportedRecord found, ImportedRecord sheet)
    {
        var tags = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var tag in sheet.Tags)
        {
            tags[WebText.Lower(tag)] = tag;
        }

        var sameCategory =
            found.Category is not null
            && sheet.Category is not null
            && WebText.Lower(found.Category) == WebText.Lower(sheet.Category);

        return found with
        {
            Category = sameCategory ? sheet.Category : found.Category,
            Tags = [.. found.Tags.Select(tag => tags.GetValueOrDefault(WebText.Lower(tag), tag))],
        };
    }

    private static bool HasNoLabel(ExtractedRecord record) =>
        LabelledCategories.Contains(record.Category, StringComparer.Ordinal)
        && record.Tags.All(tag => tag == record.Category);

    private static IReadOnlyList<ExtractedRecord> KeptWholeOf(Extraction extraction)
    {
        var ids = extraction
            .Flags.Where(flag => flag.Flag == KeptWhole)
            .Select(flag => flag.RecordId)
            .ToHashSet(StringComparer.Ordinal);

        return [.. extraction.Records.Where(record => ids.Contains(record.Id))];
    }
}
