using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>What the new sheets do to the last import.</summary>
/// <param name="Marks">Where the marks of the user go.</param>
/// <param name="Doubled">The records of the app that a sheet may now hold as well.</param>
internal sealed record SheetChange(PlacedMarks Marks, IReadOnlyList<DoubledRecord> Doubled)
{
    /// <summary>Compares the last import with the new sheets.</summary>
    /// <param name="last">The last import.</param>
    /// <param name="records">The new records.</param>
    /// <param name="skipped">The new cells with no record.</param>
    /// <returns>The change.</returns>
    public static SheetChange Between(
        LastImport last,
        IReadOnlyList<SheetRecord> records,
        IReadOnlyList<SkippedCell> skipped
    )
    {
        var fresh = MarkPlacer.Fresh(last.Records, records);
        var unread = skipped.Select(cell => new UnreadCell(cell.File, cell.Sheet, cell.Range, cell.Seen)).ToList();

        return new SheetChange(
            MarkPlacer.Place(last.Marked, last.Records, records),
            [
                .. DoubleFinder.InCells(last.Added, (last.Unread, unread), fresh),
                .. DoubleFinder.FromBank(last.FromBank, fresh),
            ]
        );
    }

    /// <summary>Finds the bills that the user paid in the app and that a sheet now has as a spend.</summary>
    /// <param name="last">The last import.</param>
    /// <param name="extraction">The new sheets.</param>
    /// <param name="records">The saved records.</param>
    /// <returns>The bills.</returns>
    public IReadOnlyList<SpentBill> BillsPaidInSheet(
        (LastImport Import, UserMarks Marks) last,
        Extraction extraction,
        ImportedRecords records
    )
    {
        var planned = extraction
            .Records.Where(record => record.Direction == Direction.Planned)
            .Select(record => record.Id)
            .ToHashSet(StringComparer.Ordinal);
        var paid = last.Marks.Paid.Select(bill => bill.ExtractId).ToHashSet(StringComparer.Ordinal);

        return
        [
            .. last
                .Import.Marked.Where(mark => paid.Contains(mark.Row.ExtractId))
                .Select(mark => (mark.RecordId, Target: Marks.Targets.GetValueOrDefault(mark.Row.ExtractId)))
                .Where(bill => bill.Target is not null && !planned.Contains(bill.Target))
                .Select(bill => new SpentBill(bill.RecordId, records.IdOf(bill.Target!))),
        ];
    }
}
