using System.Globalization;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.Totals;

/// <summary>Income and spending in one currency.</summary>
internal sealed record Total(string Currency, long IncomeMinor, long SpendMinor);

/// <summary>The totals of the periods that start in one month, `YYYY-MM`.</summary>
internal sealed record MonthTotals(string Month, IReadOnlyList<Total> Totals);

/// <summary>The totals of the periods that start in one year.</summary>
internal sealed record YearTotals(long Year, IReadOnlyList<MonthTotals> Months, IReadOnlyList<Total> Totals);

/// <summary>The sums of one period.</summary>
internal sealed record PeriodTotals(string Start, string End, IReadOnlyList<CurrencySums> Totals);

/// <summary>Adds up the records by month, year and period.</summary>
/// <param name="database">The database.</param>
internal sealed class TotalsStore(Database database)
{
    private static readonly string YearSql = $"""
        SELECT to_char(date_trunc('month', period_start), 'YYYY-MM') AS month,
               GROUPING(date_trunc('month', period_start)) = 1 AS is_year,
               currency,
               {SumsSql.Income},
               {SumsSql.Spend}
          FROM records
         WHERE user_id = $1
           AND period_start >= $2::date
           AND period_start < $3::date
           AND direction IN ('income', 'spend')
         GROUP BY GROUPING SETS ((date_trunc('month', period_start), currency), (currency))
         ORDER BY is_year, month, currency
        """;

    private static readonly string PeriodsSql = $"""
        WITH starts AS (
          SELECT DISTINCT period_start FROM records
           WHERE user_id = $1 AND period_start <= $2::date
           ORDER BY period_start DESC
           LIMIT $3
        ), mine AS (
          SELECT period_start, period_end, {SumsSql.Source} FROM records
           WHERE user_id = $1 AND period_start IN (SELECT s.period_start FROM starts AS s)
        )
        SELECT period_start AS start, max(max(period_end)) OVER (PARTITION BY period_start) AS "end", currency,
               {SumsSql.Columns}
          FROM mine
         GROUP BY period_start, currency
         ORDER BY period_start, currency
        """;

    /// <summary>Sums a year by month.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="year">The year, at most 9998, so the next one is still a day of the database.</param>
    /// <returns>The months that have records, and the whole year.</returns>
    public async Task<YearTotals> YearAsync(long userId, long year)
    {
        var rows = await database.QueryAsync(
            YearSql,
            row =>
                (
                    Month: row.Flag("is_year") ? null : row.TextOrNull("month"),
                    Total: new Total(row.Text("currency"), row.Number("income"), row.Number("spend"))
                ),
            userId,
            YearStart(year),
            YearStart(year + 1)
        );
        var months = rows.Where(row => row.Month is not null)
            .GroupBy(row => row.Month!, row => row.Total, StringComparer.Ordinal)
            .Select(month => new MonthTotals(month.Key, [.. month]));

        return new YearTotals(year, [.. months], [.. rows.Where(row => row.Month is null).Select(row => row.Total)]);
    }

    /// <summary>Sums the latest periods that have records.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="end">The start of the last period to read.</param>
    /// <param name="count">The most periods to read.</param>
    /// <returns>The periods, oldest first.</returns>
    public async Task<IReadOnlyList<PeriodTotals>> PeriodsAsync(long userId, string end, long count)
    {
        var rows = await database.QueryAsync(
            PeriodsSql,
            row => (Start: row.Day("start"), End: row.Day("end"), Sums: new CurrencySums(row)),
            userId,
            end,
            count
        );

        return
        [
            .. rows.GroupBy(row => row.Start, StringComparer.Ordinal)
                .Select(same => new PeriodTotals(same.Key, same.First().End, [.. same.Select(row => row.Sums)])),
        ];
    }

    private static string YearStart(long year) => $"{year.ToString("D4", CultureInfo.InvariantCulture)}-01-01";
}
