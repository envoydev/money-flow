using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Periods;

/// <summary>The first and the last day of a period.</summary>
internal sealed record PeriodRange(string Start, string End);

/// <summary>A period that has rows.</summary>
/// <param name="Start">The first day.</param>
/// <param name="End">The last day.</param>
/// <param name="Records">How many records it has.</param>
internal sealed record PeriodSummary(string Start, string End, long Records);

/// <summary>The periods, the newest first, and the one of today.</summary>
internal sealed record PeriodList(IReadOnlyList<PeriodSummary> Periods, PeriodRange Current);

/// <summary>What the counted records of a category add up to in one currency.</summary>
internal sealed record CategoryTotal(
    string Currency,
    long Income,
    long Spend,
    long Transfer,
    long CarryOver,
    long Planned
)
{
    /// <summary>Reads the sums of a row.</summary>
    /// <param name="row">The row.</param>
    /// <returns>The sums.</returns>
    public static CategoryTotal Of(SqlRow row) =>
        new(
            row.Text("currency"),
            row.Number("income"),
            row.Number("spend"),
            row.Number("transfer"),
            row.Number("carry_over"),
            row.Number("planned")
        );
}

/// <summary>A category in a period.</summary>
/// <param name="Name">Its name, or null for the records with none.</param>
/// <param name="Kind">What it is.</param>
/// <param name="Records">How many records it has, counted or not.</param>
/// <param name="Totals">The sums by currency.</param>
internal sealed record PeriodCategory(
    string? Name,
    CategoryKind Kind,
    long Records,
    IReadOnlyList<CategoryTotal> Totals
);

/// <summary>A balance that a sheet states for a period.</summary>
internal sealed record PeriodBalance(string Kind, string? Name, long AmountMinor, string Currency);

/// <summary>The new start day, and how many records got another period with it.</summary>
internal sealed record StartDayChange(long PeriodStartDay, long RecordsMoved);
