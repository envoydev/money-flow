using MoneyFlow.Server.Db;
using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.Periods;

/// <summary>The periods of a user and what stands in them.</summary>
/// <param name="database">The database.</param>
internal sealed class PeriodStore(Database database)
{
    /// <summary>Lists the periods that have a record or a balance.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="today">The day of the reader.</param>
    /// <returns>The periods and the one of today.</returns>
    public async Task<PeriodList> ListAsync(long userId, string today)
    {
        var periods = await database.QueryAsync(
            """
            SELECT period_start AS start, max(period_end) AS end, sum(counted)::INT AS records
              FROM (SELECT period_start, period_end, 1 AS counted FROM records WHERE user_id = $1
                    UNION ALL
                    SELECT period_start, period_end, 0 FROM balances WHERE user_id = $1) AS seen
             GROUP BY period_start
             ORDER BY period_start DESC
            """,
            row => new PeriodSummary(row.Day("start"), row.Day("end"), row.Number("records")),
            userId
        );
        var current = await database.QueryAsync(
            "SELECT period_start AS start, period_end AS end FROM period_for($1, $2::date)",
            row => new PeriodRange(row.Day("start"), row.Day("end")),
            userId,
            today
        );

        return new PeriodList(periods, current[0]);
    }

    /// <summary>Adds up the records of a period by category.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="start">The first day of the period.</param>
    /// <returns>The categories in the order of the lists.</returns>
    public async Task<IReadOnlyList<PeriodCategory>> CategoriesAsync(long userId, string start)
    {
        var rows = await database.QueryAsync(
            """
            SELECT c.name, c.kind, r.currency, count(*)::INT AS records,
                   COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'income'), 0)::BIGINT AS income,
                   COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'spend'), 0)::BIGINT AS spend,
                   COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'transfer'), 0)::BIGINT AS transfer,
                   COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'carry_over'), 0)::BIGINT AS carry_over,
                   COALESCE(sum(r.amount_minor) FILTER (WHERE r.counted AND r.direction = 'planned'), 0)::BIGINT AS planned
              FROM records AS r
              LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
             WHERE r.user_id = $1 AND r.period_start = $2::date
             GROUP BY c.name, c.kind, r.currency
             ORDER BY r.currency
            """,
            row =>
                (
                    Category: new NamedKind(row.TextOrNull("name"), CategoryKinds.Parse(row.TextOrNull("kind"))),
                    Records: row.Number("records"),
                    Total: CategoryTotal.Of(row)
                ),
            userId,
            start
        );

        return
        [
            .. rows.GroupBy(row => row.Category)
                .OrderBy(same => same.Key, CategoryKinds.Order)
                .Select(same => new PeriodCategory(
                    same.Key.Name,
                    same.Key.Kind,
                    same.Sum(row => row.Records),
                    [.. same.Select(row => row.Total)]
                )),
        ];
    }

    /// <summary>Lists the balances that the sheets state for a period.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="start">The first day of the period.</param>
    /// <returns>The balances with their shown names.</returns>
    public Task<IReadOnlyList<PeriodBalance>> BalancesAsync(long userId, string start) =>
        database.QueryAsync(
            $"""
            SELECT kind, {ShownText.OfBalance} AS name, amount_minor, currency
              FROM balances
             WHERE user_id = $1 AND period_start = $2::date
             ORDER BY kind, label, id
            """,
            row => new PeriodBalance(
                row.Text("kind"),
                row.TextOrNull("name"),
                row.Number("amount_minor"),
                row.Text("currency")
            ),
            userId,
            start
        );

    /// <summary>Reads the day of the month on which the periods of a user start.</summary>
    /// <param name="userId">The user.</param>
    /// <returns>The day, 1 to 28.</returns>
    public async Task<long> StartDayAsync(long userId) =>
        (
            await database.QueryAsync(
                "SELECT period_start_day FROM users WHERE id = $1",
                row => row.Number("period_start_day"),
                userId
            )
        )[0];

    /// <summary>Changes the start day and gives each record that was typed in the app its new period.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="day">The day, 1 to 28.</param>
    /// <returns>What changed.</returns>
    public Task<StartDayChange> ChangeStartDayAsync(long userId, long day) =>
        database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync("SELECT id FROM users WHERE id = $1 FOR UPDATE", userId);
            await session.ExecuteAsync(
                "UPDATE users SET period_start_day = $2, updated_at = now() WHERE id = $1",
                userId,
                day
            );

            return new StartDayChange(day, await MoveTypedRecordsAsync(session, userId));
        });

    /// <summary>
    /// Gives the records that were typed in the app the period of their day; `period_for` keeps one inside the imported
    /// period that holds it.
    /// </summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <returns>How many records got another period.</returns>
    public static Task<int> MoveTypedRecordsAsync(ISqlSession session, long userId) =>
        session.ExecuteAsync(
            """
            UPDATE records AS r
               SET period_start = p.period_start, period_end = p.period_end,
                   updated_at = now(), version = r.version + 1
              FROM records AS dated
             CROSS JOIN LATERAL period_for(dated.user_id, dated.occurred_on) AS p
             WHERE r.id = dated.id
               AND r.user_id = $1
               AND r.source_cell_id IS NULL
               AND r.occurred_on IS NOT NULL
               AND (r.period_start, r.period_end) IS DISTINCT FROM (p.period_start, p.period_end)
            """,
            userId
        );
}
