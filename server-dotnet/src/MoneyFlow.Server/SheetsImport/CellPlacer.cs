using System.Globalization;
using System.Text.RegularExpressions;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Where the unread cells of the last import are now.</summary>
/// <param name="Moved">From the id of a cell to its new range.</param>
/// <param name="Displaced">The cells whose address now holds a cell that may be another one.</param>
internal sealed record PlacedCells(IReadOnlyDictionary<long, string> Moved, IReadOnlyList<long> Displaced);

/// <summary>
/// Follows the unread cells from one import to the next. Such a cell has no value to know it by, only its kind, so
/// cells are followed in their order down one column, and an unclear order is not guessed.
/// </summary>
internal static partial class CellPlacer
{
    /// <summary>Finds where each cell is now.</summary>
    /// <param name="before">The cells of the last import.</param>
    /// <param name="after">The cells of this one.</param>
    /// <returns>The cells that moved and those that lost their address.</returns>
    public static PlacedCells Place(IReadOnlyList<StoredCell> before, IReadOnlyList<UnreadCell> after)
    {
        var groups = after.ToLookup(GroupOf);
        var placed = new HashSet<long>();
        var moved = new Dictionary<long, string>();
        foreach (var cells in before.GroupBy(stored => GroupOf(stored.Cell)))
        {
            foreach (var (cell, range) in Follow([.. cells], [.. groups[cells.Key].OrderBy(RowOf)]))
            {
                placed.Add(cell.Id);
                if (range != cell.Cell.Range)
                {
                    moved[cell.Id] = range;
                }
            }
        }

        var taken = after.Select(AddressOf).ToHashSet();
        var displaced = before
            .Where(stored => !placed.Contains(stored.Id) && taken.Contains(AddressOf(stored.Cell)))
            .Select(stored => stored.Id);

        return new PlacedCells(moved, [.. displaced]);
    }

    /// <summary>Follows the cells of one kind in one column, or none of them when their order is unclear.</summary>
    private static IEnumerable<(StoredCell Cell, string Range)> Follow(
        IReadOnlyList<StoredCell> cells,
        IReadOnlyList<UnreadCell> now
    )
    {
        var was = cells.OrderBy(stored => RowOf(stored.Cell)).ToList();
        var ranges = now.Select(cell => cell.Range).ToHashSet(StringComparer.Ordinal);
        var stayed = was.Where(stored => ranges.Contains(stored.Cell.Range)).ToList();
        if (stayed.Count == was.Count || stayed.Count == now.Count)
        {
            return stayed.Select(stored => (stored, stored.Cell.Range));
        }

        return MovedTogether(was, now) ? was.Zip(now, (stored, cell) => (stored, cell.Range)) : [];
    }

    /// <summary>Rows added, or rows deleted, above cells move each one at least as far as the one above it.</summary>
    private static bool MovedTogether(List<StoredCell> before, IReadOnlyList<UnreadCell> after)
    {
        if (before.Count != after.Count)
        {
            return false;
        }

        var steps = before.Zip(after, (was, now) => RowOf(now) - RowOf(was.Cell)).ToList();

        return Grows(steps) || Grows([.. steps.Select(step => -step)]);
    }

    private static bool Grows(List<long> steps) =>
        steps.Index().All(at => at.Item >= Math.Max(0, at.Index == 0 ? 0 : steps[at.Index - 1]));

    private static (string File, string Sheet, string Range) AddressOf(UnreadCell cell) =>
        (cell.File, cell.Sheet, cell.Range);

    private static (string File, string Sheet, string? Seen, string Column) GroupOf(UnreadCell cell) =>
        (cell.File, cell.Sheet, cell.Seen, Digits().Replace(cell.Range, ""));

    private static long RowOf(UnreadCell cell) =>
        long.TryParse(Digits().Match(cell.Range).ValueSpan, CultureInfo.InvariantCulture, out var row) ? row : 0;

    [GeneratedRegex("[0-9]+")]
    private static partial Regex Digits();
}
