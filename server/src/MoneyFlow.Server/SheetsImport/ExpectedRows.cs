using MoneyFlow.Server.Periods;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>The rows that an extraction must give.</summary>
/// <param name="Records">The records.</param>
/// <param name="Balances">The balances.</param>
/// <param name="Flags">The doubts about a record.</param>
internal sealed record ExpectedRows(
    IReadOnlyList<ImportedRecord> Records,
    IReadOnlyList<ImportedBalance> Balances,
    IReadOnlyList<RecordFlag> Flags
)
{
    /// <summary>Reads them from the extraction.</summary>
    /// <param name="extraction">The extraction.</param>
    /// <param name="exponents">The decimals of the currencies.</param>
    /// <returns>The rows.</returns>
    /// <exception cref="ExtractionError">A currency is unknown or cannot hold an amount.</exception>
    public static ExpectedRows Of(Extraction extraction, CurrencyExponents exponents) =>
        new(
            [.. extraction.Records.Select(record => RecordOf(record, exponents))],
            [.. extraction.Balances.Select(balance => BalanceOf(balance, exponents))],
            extraction.Flags
        );

    private static ImportedRecord RecordOf(ExtractedRecord record, CurrencyExponents exponents) =>
        new(
            record.Id,
            record.Date,
            record.PeriodStart,
            record.PeriodEnd,
            exponents.MinorUnits($"records.jsonl {record.Id}", record.Amount, record.Currency),
            record.Currency,
            record.Direction,
            record.Label,
            record.Category,
            MarkedKind(record),
            record.Tags,
            ImportedRecords.CountedInSheet(record)
        );

    private static ImportedBalance BalanceOf(ExtractedBalance balance, CurrencyExponents exponents) =>
        new(
            balance.Id,
            balance.PeriodStart,
            balance.PeriodEnd,
            exponents.MinorUnits($"balances.jsonl {balance.Id}", balance.Amount, balance.Currency),
            balance.Currency,
            balance.Kind,
            balance.Label
        );

    /// <summary>
    /// The kind that the sheet marks a record with, or null. The labels of a sheet category can be the user's own.
    /// </summary>
    private static CategoryKind? MarkedKind(ExtractedRecord record)
    {
        if (CategoryKinds.Sheet.Contains(record.Category))
        {
            return null;
        }

        if (record.Tags.Contains("savings"))
        {
            return CategoryKind.Savings;
        }

        return record.Tags.Contains("pot") ? CategoryKind.Pot : null;
    }
}
