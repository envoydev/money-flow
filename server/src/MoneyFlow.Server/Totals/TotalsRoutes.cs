using System.Globalization;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Totals;

/// <summary>The totals of a year and of the latest periods.</summary>
/// <param name="totals">The totals.</param>
internal sealed class TotalsRoutes(TotalsStore totals) : IRoutes
{
    private const int YearDigits = 4;
    private const int MaxYear = 9998;
    private const int MaxPeriods = 24;

    private static readonly string[] Counts =
    [
        .. Enumerable.Range(1, MaxPeriods).Select(count => count.ToString(CultureInfo.InvariantCulture)),
    ];

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead("/api/totals", ShowYearAsync);
        routes.MapRead("/api/totals/periods", ShowPeriodsAsync);
    }

    private async Task<IResult> ShowYearAsync(SignedIn who, RequestInput input)
    {
        var text = input.Query.Only("year").RequiredText("year", HasYearShape);
        var year = long.Parse(text, CultureInfo.InvariantCulture);
        if (year is < 1 or > MaxYear)
        {
            throw ApiError.OverLimit(Reason.YearRange, $"year must be 1 to {MaxYear}.", MaxYear);
        }

        return ApiAnswer.Ok(await totals.YearAsync(who.UserId, year));
    }

    private async Task<IResult> ShowPeriodsAsync(SignedIn who, RequestInput input)
    {
        var query = input.Query.Only("end", "count");
        var end = query.RequiredText("end", DayText.HasShape);
        var count = query.RequiredText("count", text => Counts.Contains(text, StringComparer.Ordinal));

        return ApiAnswer.Ok(
            new Page(
                await totals.PeriodsAsync(
                    who.UserId,
                    DayText.Real(end, "end"),
                    long.Parse(count, CultureInfo.InvariantCulture)
                )
            )
        );
    }

    private static bool HasYearShape(string text) => text.Length == YearDigits && text.All(char.IsAsciiDigit);

    private sealed record Page(IReadOnlyList<PeriodTotals> Items);
}
