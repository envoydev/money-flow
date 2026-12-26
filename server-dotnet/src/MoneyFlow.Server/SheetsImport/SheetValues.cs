namespace MoneyFlow.Server.SheetsImport;

/// <summary>Saves what the sheets say beside their records: the doubts, the balances and the totals.</summary>
internal static class SheetValues
{
    private const string Failing = "fail";

    /// <summary>Saves the doubts about records, each once.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="flags">The doubts.</param>
    /// <param name="records">The saved records.</param>
    /// <returns>How many doubts there are.</returns>
    public static Task<int> SaveFlagsAsync(
        ImportScope scope,
        IReadOnlyList<RecordFlag> flags,
        ImportedRecords records
    ) =>
        scope.ExecuteAsync(
            """
            INSERT INTO record_flags (user_id, record_id, flag)
            SELECT $1, * FROM unnest($2::bigint[], $3::text[])
            ON CONFLICT (record_id, flag) DO NOTHING
            """,
            flags.Select(flag => records.IdOf(flag.RecordId)),
            flags.Select(flag => flag.Flag)
        );

    /// <summary>Saves the balances.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="balances">The balances with their amounts.</param>
    /// <param name="cells">Their cells.</param>
    /// <returns>How many balances there are.</returns>
    public static Task<int> SaveBalancesAsync(
        ImportScope scope,
        IReadOnlyList<(ExtractedBalance Balance, long AmountMinor)> balances,
        SourceCells cells
    ) =>
        scope.ExecuteAsync(
            """
            INSERT INTO balances (user_id, source_cell_id, period_start, period_end, kind, label,
                                  amount_minor, currency)
            SELECT $1, * FROM unnest($2::bigint[], $3::date[], $4::date[], $5::text[], $6::text[],
                                     $7::bigint[], $8::text[])
            """,
            balances.Select(one => Tracked.Find(cells.ByExtractId, one.Balance.Id, "a balance cell")),
            balances.Select(one => one.Balance.PeriodStart),
            balances.Select(one => one.Balance.PeriodEnd),
            balances.Select(one => one.Balance.Kind),
            balances.Select(one => one.Balance.Label),
            balances.Select(one => one.AmountMinor),
            balances.Select(one => one.Balance.Currency)
        );

    /// <summary>Replaces the totals of the sheets.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="totals">The totals.</param>
    /// <returns>How many do not add up.</returns>
    public static async Task<int> SaveTotalsAsync(ImportScope scope, IReadOnlyList<SheetTotal> totals)
    {
        await scope.ExecuteAsync("DELETE FROM sheet_totals WHERE user_id = $1");
        await scope.ExecuteAsync(
            """
            INSERT INTO sheet_totals (user_id, file, sheet, cell, status, cached, expected, difference, left_out, reason)
            SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
                                     $8::text[], $9::int[], $10::text[])
            """,
            totals.Select(total => total.File),
            totals.Select(total => total.Sheet),
            totals.Select(total => total.Cell),
            totals.Select(total => total.Status),
            totals.Select(total => total.Cached),
            totals.Select(total => total.Expected),
            totals.Select(total => total.Difference),
            totals.Select(total => total.LeftOut),
            totals.Select(total => total.Reason)
        );

        return totals.Count(total => total.Status == Failing);
    }
}
