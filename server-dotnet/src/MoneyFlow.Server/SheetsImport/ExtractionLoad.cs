using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Replaces the imported rows of one user by those of an extraction.</summary>
internal sealed class ExtractionLoad
{
    private readonly ImportScope _scope;
    private readonly Extraction _extraction;
    private readonly SheetAmounts _amounts;
    private readonly LastImport _last;
    private readonly UserMarks _marks;
    private readonly IReadOnlyList<long> _sheetMarks;

    private ExtractionLoad(ImportScope scope, Extraction extraction, Before before)
    {
        _scope = scope;
        _extraction = extraction;
        (_amounts, _marks, _sheetMarks, _last) = before;
    }

    /// <summary>Loads an extraction as a step of a transaction.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="extraction">The extraction.</param>
    /// <returns>The counts.</returns>
    /// <exception cref="ExtractionError">An amount or a currency is wrong.</exception>
    public static async Task<ImportCounts> RunAsync(ImportScope scope, Extraction extraction)
    {
        var before = new Before(
            await SheetAmounts.ReadAsync(scope, extraction),
            await UserMarks.ReadAsync(scope),
            await SheetMarks.ReadAsync(scope),
            await LastImport.ReadAsync(scope)
        );

        return await new ExtractionLoad(scope, extraction, before).ReplaceAsync();
    }

    private async Task<ImportCounts> ReplaceAsync()
    {
        var change = SheetChange.Between(_last, _amounts.Records, _extraction.Skipped);
        await SourceCells.RemoveImportedAsync(_scope);
        var cells = await SourceCells.SaveAsync(_scope, _extraction);
        var records = await ImportedRecords.SaveAsync(
            _scope,
            [.. _extraction.Records.Zip(_amounts.Records, (record, row) => (record, row.AmountMinor))],
            cells
        );
        var kept = _marks.At(change.Marks.Targets);
        var paidBillsKept = await RestoreAsync(kept, records);
        var accounts = _extraction.PaidFrom is { } paidFrom
            ? await PaidFromAccounts.LoadAsync(_scope, paidFrom, records)
            : new AccountCounts(0, 0, 0);

        return await CountAsync(new Loaded(change, cells, records, kept, paidBillsKept, accounts));
    }

    /// <summary>Puts back what the user said; the first word on an account stays, so the order matters.</summary>
    private async Task<int> RestoreAsync(UserMarks kept, ImportedRecords records)
    {
        await KeptMarks.RestoreAsync(_scope, kept.Classified, records);
        await SheetMarks.RemoveUnusedAsync(_scope, _sheetMarks);
        var paidBillsKept = await KeptPayments.RestoreAsync(_scope, kept.Paid, records);
        await KeptPayments.RestoreSavingsAsync(_scope, kept.FromSaving, records);
        await PaidFromAccounts.NameAsync(
            _scope,
            [.. kept.Chosen.Select(one => new NamedAccount(records.IdOf(one.ExtractId), one.StorageId, one.Basis))]
        );

        return paidBillsKept;
    }

    /// <summary>Saves the values beside the records and counts everything.</summary>
    private async Task<ImportCounts> CountAsync(Loaded loaded)
    {
        var (change, cells, records, kept, paidBillsKept, accounts) = loaded;
        var flags = await SheetValues.SaveFlagsAsync(_scope, _extraction.Flags, records);
        var balances = await SheetValues.SaveBalancesAsync(
            _scope,
            [.. _extraction.Balances.Zip(_amounts.Balances)],
            cells
        );
        var totalsFailing = await SheetValues.SaveTotalsAsync(_scope, _extraction.Totals);
        var cellCounts = await SheetCells.LoadAsync(_scope, _extraction);
        await PeriodStore.MoveTypedRecordsAsync(_scope.Session, _scope.UserId);

        return new ImportCounts
        {
            Records = records.Count,
            Balances = balances,
            Flags = flags,
            Categories = records.Categories,
            Tags = records.Tags,
            Cells = cellCounts,
            TotalsFailing = totalsFailing,
            ClassificationsKept = kept.Classified.Count,
            ClassificationsLost = _marks.Classified.Count - kept.Classified.Count,
            PaidBillsKept = paidBillsKept,
            Accounts = accounts,
            MarksMoved = change.Marks.Moved,
            LostMarks = change.Marks.Lost,
            BillsPaidInSheet = change.BillsPaidInSheet((_last, _marks), _extraction, records),
            Doubled = change.Doubled,
            Texts = await KnownWordings.TranslateAsync(_scope.Session, _scope.UserId),
            PaidFrom = await PaidFromAccounts.CountAsync(_scope),
        };
    }

    /// <summary>What is read before the first row goes away.</summary>
    private sealed record Before(
        SheetAmounts Amounts,
        UserMarks Marks,
        IReadOnlyList<long> SheetMarks,
        LastImport Last
    );

    private sealed record Loaded(
        SheetChange Change,
        SourceCells Cells,
        ImportedRecords Records,
        UserMarks Kept,
        int PaidBillsKept,
        AccountCounts Accounts
    );
}
