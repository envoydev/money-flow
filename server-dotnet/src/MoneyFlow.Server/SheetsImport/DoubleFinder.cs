using System.Globalization;
using System.Text.RegularExpressions;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>
/// Finds the records of the app that a sheet may now hold as well. Only a fresh record of a sheet counts, because a
/// new row moves its neighbours onto the old addresses.
/// </summary>
internal static partial class DoubleFinder
{
    /// <summary>The bank can book a payment up to 2 days after the day that the user wrote in the sheet.</summary>
    private const int BankDelayDays = 2;

    private const long RoundingMinor = 100;

    /// <summary>Finds the records that the user added for an unread cell.</summary>
    /// <param name="added">Those records.</param>
    /// <param name="unread">The unread cells of the last import and of this one.</param>
    /// <param name="fresh">The fresh records of the sheets.</param>
    /// <returns>The records that may be counted twice.</returns>
    public static IReadOnlyList<DoubledRecord> InCells(
        IReadOnlyList<CellRecord> added,
        (IReadOnlyList<UnreadCell> Before, IReadOnlyList<UnreadCell> Now) unread,
        IReadOnlyList<SheetRecord> fresh
    )
    {
        var (before, now) = (unread.Before.CountBy(KindOf).ToDictionary(), unread.Now.CountBy(KindOf).ToDictionary());

        return Doubled(added, record =>
        {
            var kind = KindOf(record.Cell);
            var wasRead = now.GetValueOrDefault(kind) < before.GetValueOrDefault(kind);
            var inSheet = fresh.Where(row => row.File == record.Cell.File && row.Sheet == record.Cell.Sheet).ToList();
            var match = inSheet.Find(row => RangesMeet(row.Range, record.Cell.Range))
                ?? inSheet.Find(row =>
                    wasRead && row.AmountMinor == record.AmountMinor && row.Currency == record.Currency
                );

            return (record.RecordId, match);
        });
    }

    /// <summary>Finds the records that were added from the bank.</summary>
    /// <param name="fromBank">Those records.</param>
    /// <param name="fresh">The fresh records of the sheets.</param>
    /// <returns>The records that may be counted twice.</returns>
    public static IReadOnlyList<DoubledRecord> FromBank(
        IReadOnlyList<BankRecord> fromBank,
        IReadOnlyList<SheetRecord> fresh
    ) => Doubled(fromBank, payment => (payment.RecordId, fresh.FirstOrDefault(row => IsSamePayment(payment, row))));

    private static IReadOnlyList<DoubledRecord> Doubled<T>(
        IReadOnlyList<T> records,
        Func<T, (long RecordId, SheetRecord? Match)> find
    ) =>
        [
            .. records
                .Select(find)
                .Where(found => found.Match is not null)
                .Select(found => new DoubledRecord(found.RecordId, found.Match!.Range)),
        ];

    private static bool IsSamePayment(BankRecord payment, SheetRecord row) =>
        row.Direction == payment.Direction
        && row.Currency == payment.Currency
        && Math.Abs(row.AmountMinor - payment.AmountMinor) <= RoundingMinor
        && DaysMeet(payment.Day, row);

    private static bool DaysMeet(string bankDay, SheetRecord row)
    {
        if (row.Day is null)
        {
            return string.CompareOrdinal(row.PeriodStart, bankDay) <= 0
                && string.CompareOrdinal(bankDay, row.PeriodEnd) <= 0;
        }

        return DayNumber(bankDay) - DayNumber(row.Day) is >= 0 and <= BankDelayDays;
    }

    private static int DayNumber(string day) =>
        DateOnly.ParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture).DayNumber;

    private static (string File, string Sheet, string? Seen) KindOf(UnreadCell cell) =>
        (cell.File, cell.Sheet, cell.Seen);

    private static bool RangesMeet(string one, string two) =>
        Span.Of(one) is { } left
        && Span.Of(two) is { } right
        && left.Row == right.Row
        && left.From <= right.To
        && right.From <= left.To;

    /// <summary>The tools write one cell (`B1`) or a part of one row (`A1:C1`).</summary>
    [GeneratedRegex(@"\A(?<first>[A-Z]{1,3})(?<row>[1-9][0-9]*)(?::(?<last>[A-Z]{1,3})\k<row>)?\z")]
    private static partial Regex CellRange();

    private sealed record Span(string Row, int From, int To)
    {
        public static Span? Of(string range)
        {
            var match = CellRange().Match(range);
            if (!match.Success)
            {
                return null;
            }

            var (first, last) = (match.Groups["first"].Value, match.Groups["last"].Value);

            return new Span(match.Groups["row"].Value, NumberOf(first), NumberOf(last.Length > 0 ? last : first));
        }

        private static int NumberOf(string letters) =>
            letters.Aggregate(0, (sum, letter) => (sum * 26) + letter - 'A' + 1);
    }
}
