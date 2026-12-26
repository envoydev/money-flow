using MoneyFlow.Server.Db;
using MoneyFlow.Server.Periods;

namespace MoneyFlow.Server.Budget;

/// <summary>The one line to read of a budget.</summary>
internal sealed record WantedLine(long CategoryId, string Currency);

/// <summary>Reads the period and the lines of a month.</summary>
internal static class BudgetSql
{
    private const int MonthLength = 7;

    /// <summary>
    /// The period that starts in a month: an imported one when the sheets have it, else the one that `period_for` gives
    /// the start day, or the day after a sheet period that still covers the start day.
    /// </summary>
    private const string MonthPeriod = """
        WITH sheet AS (
          SELECT period_start AS s, max(period_end) AS e
            FROM (SELECT period_start, period_end FROM records
                   WHERE user_id = $1 AND source_cell_id IS NOT NULL
                     AND period_start >= $2::date AND period_start < ($2::date + INTERVAL '1 month')
                  UNION ALL
                  SELECT period_start, period_end FROM balances
                   WHERE user_id = $1
                     AND period_start >= $2::date AND period_start < ($2::date + INTERVAL '1 month')) AS seen
           GROUP BY period_start
           ORDER BY period_start
           LIMIT 1
        ),
        computed AS (
          SELECT make_date(extract(YEAR FROM $2::date)::INT, extract(MONTH FROM $2::date)::INT,
                           u.period_start_day) AS s
            FROM users AS u
           WHERE u.id = $1
        ),
        free AS (
          SELECT coalesce((SELECT max(r.period_end) + 1 FROM records AS r
                            WHERE r.user_id = $1 AND r.source_cell_id IS NOT NULL
                              AND r.period_start < c.s AND r.period_end >= c.s), c.s) AS day
            FROM computed AS c
        )
        SELECT s AS period_start, e AS period_end FROM sheet
        UNION ALL
        SELECT p.period_start, p.period_end FROM free, period_for($1, free.day) AS p
         WHERE NOT EXISTS (SELECT 1 FROM sheet)
        """;

    /// <summary>One line per category and currency with a plan in the month or a spend in its period.</summary>
    private const string Lines = """
        WITH spent AS (
          SELECT r.category_id, r.currency, sum(r.amount_minor)::BIGINT AS spent
            FROM records AS r
           WHERE r.user_id = $1 AND r.period_start = $2::date AND r.direction = 'spend' AND r.counted
           GROUP BY r.category_id, r.currency
        ),
        plans AS (
          SELECT p.category_id, p.currency, p.amount_minor
            FROM category_plans AS p
           WHERE p.user_id = $1 AND p.period_month = $3::date
        )
        SELECT c.name AS category, c.kind, coalesce(p.currency, s.currency) AS currency,
               p.amount_minor AS planned, coalesce(s.spent, 0)::BIGINT AS spent
          FROM plans AS p
          FULL JOIN spent AS s ON s.category_id = p.category_id AND s.currency = p.currency
          LEFT JOIN categories AS c ON c.user_id = $1 AND c.id = coalesce(p.category_id, s.category_id)
         WHERE $4::bigint IS NULL
            OR (coalesce(p.category_id, s.category_id) = $4::bigint
                AND coalesce(p.currency, s.currency) = $5::text)
        """;

    /// <summary>Finds the first day of a month.</summary>
    /// <param name="month">The month, `YYYY-MM`.</param>
    /// <returns>The day.</returns>
    public static string FirstDay(string month) => $"{month}-01";

    /// <summary>Finds the month of a day.</summary>
    /// <param name="day">The day.</param>
    /// <returns>The month, `YYYY-MM`.</returns>
    public static string MonthOf(string day) => day[..MonthLength];

    /// <summary>Reads a period.</summary>
    /// <param name="row">A row with its first and last day.</param>
    /// <returns>The period.</returns>
    public static PeriodRange ReadPeriod(SqlRow row) => new(row.Day("period_start"), row.Day("period_end"));

    /// <summary>Finds the period that starts in a month.</summary>
    /// <param name="session">The connection.</param>
    /// <param name="userId">The user.</param>
    /// <param name="month">The month.</param>
    /// <returns>The period.</returns>
    public static async Task<PeriodRange> PeriodAsync(ISqlSession session, long userId, string month)
    {
        var found = await session.QueryAsync(MonthPeriod, ReadPeriod, userId, FirstDay(month));

        return found[0];
    }

    /// <summary>Reads the lines of a month.</summary>
    /// <param name="session">The connection.</param>
    /// <param name="userId">The user.</param>
    /// <param name="when">The month of the plans and the period of the spending.</param>
    /// <param name="only">One line to read; null for all.</param>
    /// <returns>The lines in the order of the categories, then by currency.</returns>
    public static async Task<IReadOnlyList<BudgetLine>> LinesAsync(
        ISqlSession session,
        long userId,
        (string Month, PeriodRange Period) when,
        WantedLine? only = null
    )
    {
        var rows = await session.QueryAsync(
            Lines,
            row => new BudgetLine(
                row.TextOrNull("category"),
                CategoryKinds.ParseOrNull(row.TextOrNull("kind")),
                row.Text("currency"),
                row.NumberOrNull("planned"),
                row.Number("spent")
            ),
            userId,
            when.Period.Start,
            FirstDay(when.Month),
            only?.CategoryId,
            only?.Currency
        );

        return
        [
            .. rows.OrderBy(
                    line => new NamedKind(line.Category, line.CategoryKind ?? CategoryKind.None),
                    CategoryKinds.Order
                )
                .ThenBy(line => line.Currency, StringComparer.Ordinal),
        ];
    }
}
