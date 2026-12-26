using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Where the marks of the user go in a new import.</summary>
/// <param name="Targets">From the extract id of a marked record to that of the record that gets the mark.</param>
/// <param name="Moved">How many marks went to another address.</param>
/// <param name="Lost">The ids of the marked records with no clear target.</param>
internal sealed record PlacedMarks(IReadOnlyDictionary<string, string> Targets, int Moved, IReadOnlyList<long> Lost);

/// <summary>
/// Finds the record of a new import that each marked record became. An address names a place and not a record, so a
/// mark goes only where its values lead; with more than one answer it is lost.
/// </summary>
internal sealed class MarkPlacer
{
    private readonly Dictionary<RowKey, int> _countBefore;
    private readonly ILookup<RowKey, SheetRecord> _equalRows;
    private readonly ILookup<Values, SheetRecord> _freshByValues;
    private readonly ILookup<Values, SheetRecord> _freshOnAnyDay;

    private MarkPlacer(IReadOnlyList<SheetRecord> before, IReadOnlyList<SheetRecord> after, HashSet<string> settled)
    {
        var fresh = Fresh(before, after).Where(record => !settled.Contains(record.ExtractId)).ToList();
        _countBefore = CountRows(before);
        _equalRows = after.ToLookup(RowKey.Of);
        _freshByValues = fresh.ToLookup(Values.Of);
        _freshOnAnyDay = fresh.ToLookup(record => Values.Of(record) with { Day = null });
    }

    /// <summary>Finds the records whose values and direction stand in their sheet more often than before.</summary>
    /// <param name="before">The records of the last import.</param>
    /// <param name="after">The records of this one.</param>
    /// <returns>The fresh ones, in their order.</returns>
    public static IReadOnlyList<SheetRecord> Fresh(IReadOnlyList<SheetRecord> before, IReadOnlyList<SheetRecord> after)
    {
        var (counts, now) = (CountRows(before), CountRows(after));

        return [.. after.Where(record => now[RowKey.Of(record)] > counts.GetValueOrDefault(RowKey.Of(record)))];
    }

    /// <summary>Places the marks.</summary>
    /// <param name="marked">The marked records of the last import.</param>
    /// <param name="before">All its records.</param>
    /// <param name="after">The records of the new import.</param>
    /// <returns>Where each mark goes, and which are lost.</returns>
    public static PlacedMarks Place(
        IReadOnlyList<MarkedRecord> marked,
        IReadOnlyList<SheetRecord> before,
        IReadOnlyList<SheetRecord> after
    )
    {
        var targets = Unchanged(marked, after);
        var settled = targets.Values.ToHashSet(StringComparer.Ordinal);
        var placer = new MarkPlacer(before, after, settled);
        var claims = marked
            .Where(mark => !targets.ContainsKey(mark.Row.ExtractId))
            .Select(mark => new Claim(mark, placer.TargetOf(mark.Row)?.ExtractId))
            .ToList();
        var claimed = claims.ToLookup(claim => claim.Target, StringComparer.Ordinal);
        var won = claims.ToLookup(claim =>
            claim.Target is { } target && !settled.Contains(target) && claimed[target].Count() == 1
        );
        foreach (var claim in won[true])
        {
            targets[claim.Mark.Row.ExtractId] = claim.Target!;
        }

        return new PlacedMarks(
            targets,
            won[true].Count(claim => claim.Target != claim.Mark.Row.ExtractId),
            [.. won[false].Select(claim => claim.Mark.RecordId)]
        );
    }

    /// <summary>A mark stays on a row that is still at its address with the same values.</summary>
    private static Dictionary<string, string> Unchanged(
        IReadOnlyList<MarkedRecord> marked,
        IReadOnlyList<SheetRecord> after
    )
    {
        var byId = new Dictionary<string, SheetRecord>(StringComparer.Ordinal);
        foreach (var record in after)
        {
            byId[record.ExtractId] = record;
        }

        return marked
            .Select(mark => mark.Row)
            .Where(row => byId.TryGetValue(row.ExtractId, out var own) && RowKey.Of(own) == RowKey.Of(row))
            .Select(row => row.ExtractId)
            .Distinct(StringComparer.Ordinal)
            .ToDictionary(id => id, StringComparer.Ordinal);
    }

    private static Dictionary<RowKey, int> CountRows(IEnumerable<SheetRecord> records) =>
        records.CountBy(RowKey.Of).ToDictionary();

    private SheetRecord? TargetOf(SheetRecord mark)
    {
        var row = RowKey.Of(mark);
        var equal = _equalRows[row].ToList();
        var sameValues = mark is { Direction: Direction.Planned, Day: null } ? _freshOnAnyDay : _freshByValues;
        var changed = sameValues[row.Values].Where(record => RowKey.Of(record) != row).ToList();
        if (equal.Count >= _countBefore.GetValueOrDefault(row))
        {
            return equal.Count == 1 && changed.Count == 0 ? equal[0] : null;
        }

        return changed.Find(record => record.ExtractId == mark.ExtractId)
            ?? (equal.Count == 0 && changed.Count == 1 ? changed[0] : null);
    }

    private sealed record Claim(MarkedRecord Mark, string? Target);

    private readonly record struct Values(
        string File,
        string Sheet,
        string? Day,
        long AmountMinor,
        string Currency,
        string? Text
    )
    {
        public static Values Of(SheetRecord record) =>
            new(record.File, record.Sheet, record.Day, record.AmountMinor, record.Currency, record.Text);
    }

    private readonly record struct RowKey(Direction Direction, Values Values)
    {
        public static RowKey Of(SheetRecord record) => new(record.Direction, Values.Of(record));
    }
}
