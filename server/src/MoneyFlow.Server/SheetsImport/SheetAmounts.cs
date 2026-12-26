namespace MoneyFlow.Server.SheetsImport;

/// <summary>The amounts of an extraction in minor units.</summary>
/// <param name="Records">Its records, in their order.</param>
/// <param name="Balances">The amounts of its balances, in their order.</param>
internal sealed record SheetAmounts(IReadOnlyList<SheetRecord> Records, IReadOnlyList<long> Balances)
{
    /// <summary>Reads the amounts by the exponents of the table `currencies`.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="extraction">The extraction.</param>
    /// <returns>The amounts.</returns>
    /// <exception cref="ExtractionError">A currency is unknown or cannot hold an amount.</exception>
    public static async Task<SheetAmounts> ReadAsync(ImportScope scope, Extraction extraction)
    {
        var exponents = await CurrencyExponents.ReadAsync(scope.Session);
        var records = extraction.Records.Select(record =>
            ToRow(record, exponents.MinorUnits($"records.jsonl {record.Id}", record.Amount, record.Currency))
        );
        var balances = extraction.Balances.Select(balance =>
            exponents.MinorUnits($"balances.jsonl {balance.Id}", balance.Amount, balance.Currency)
        );

        return new SheetAmounts([.. records], [.. balances]);
    }

    private static SheetRecord ToRow(ExtractedRecord record, long amountMinor) =>
        new(
            record.Id,
            record.Source.File,
            record.Source.Sheet,
            record.Source.Range,
            record.Date,
            record.PeriodStart,
            record.PeriodEnd,
            amountMinor,
            record.Currency,
            record.Label,
            record.Direction
        );
}
