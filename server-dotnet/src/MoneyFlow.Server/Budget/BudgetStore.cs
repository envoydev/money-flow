using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Budget;

/// <summary>What is planned and what is spent in one category and currency.</summary>
internal sealed record BudgetLine(
    string? Category,
    CategoryKind? CategoryKind,
    string Currency,
    long? PlannedMinor,
    long SpentMinor
);

/// <summary>The plans of a month beside the spending of the period that starts in it.</summary>
internal sealed record MonthBudget(string Month, PeriodRange Period, IReadOnlyList<BudgetLine> Lines);

/// <summary>A plan to set, or to remove when the amount is 0.</summary>
internal sealed record PlanChange(string Month, string Category, string Currency, long AmountMinor);

/// <summary>The line after a change.</summary>
/// <param name="Line">The line.</param>
/// <param name="PlanId">The plan written or removed; null when a removal found no plan.</param>
internal sealed record ChangedPlan(BudgetLine Line, long? PlanId);

/// <summary>What a copy of plans did.</summary>
/// <param name="Copied">How many plans it added.</param>
/// <param name="From">The month that the plans come from; null when no earlier month has one.</param>
/// <param name="Budget">The budget after it.</param>
internal sealed record CopiedPlans(int Copied, string? From, MonthBudget Budget);

/// <summary>The month budget: plans per category, month and currency, and what was spent.</summary>
/// <param name="database">The database.</param>
internal sealed class BudgetStore(Database database)
{
    /// <summary>Reads the budget of a month.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="month">The month, `YYYY-MM`.</param>
    /// <returns>The budget.</returns>
    public Task<MonthBudget> ForMonthAsync(long userId, string month) => ReadAsync(database, userId, month);

    /// <summary>Reads the budget of the period that a day is in.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="day">The day.</param>
    /// <returns>The budget of the month in which that period starts.</returns>
    public async Task<MonthBudget> ForDayAsync(long userId, string day)
    {
        var found = await database.QueryAsync(
            "SELECT period_start, period_end FROM period_for($1, $2::date)",
            BudgetSql.ReadPeriod,
            userId,
            day
        );
        var month = BudgetSql.MonthOf(found[0].Start);

        return new MonthBudget(month, found[0], await BudgetSql.LinesAsync(database, userId, (month, found[0])));
    }

    /// <summary>Sets a plan, or removes it when the amount is 0.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="change">The plan.</param>
    /// <returns>The line after the change.</returns>
    /// <exception cref="ApiError">There is no such currency.</exception>
    public Task<ChangedPlan> SetPlanAsync(long userId, PlanChange change) =>
        database.InTransactionAsync(async session =>
        {
            await RequireCurrencyAsync(session, change.Currency);
            var categoryId =
                change.AmountMinor == 0
                    ? await NameStore.Categories.FindAsync(session, userId, change.Category)
                    : await EnsureCategoryAsync(session, userId, change.Category);
            if (categoryId is not { } id)
            {
                return new ChangedPlan(await EmptyLineAsync(session, change.Category, change.Currency), PlanId: null);
            }

            var planId = await WritePlanAsync(session, (userId, id), change);
            var budget = await ReadAsync(session, userId, change.Month, new WantedLine(id, change.Currency));
            var line =
                budget.Lines.Count > 0
                    ? budget.Lines[0]
                    : await EmptyLineAsync(session, await NameOfAsync(session, userId, id), change.Currency);

            return new ChangedPlan(line, planId);
        });

    /// <summary>
    /// Copies the plans of the latest earlier month that has any. A plan that the month already has stays.
    /// </summary>
    /// <param name="userId">The user.</param>
    /// <param name="month">The month to fill.</param>
    /// <returns>What was copied, and the budget after it.</returns>
    public Task<CopiedPlans> CopyPlansAsync(long userId, string month) =>
        database.InTransactionAsync(async session =>
        {
            var found = await session.QueryAsync(
                """
                SELECT to_char(max(period_month), 'YYYY-MM') AS month
                  FROM category_plans WHERE user_id = $1 AND period_month < $2::date
                """,
                row => row.TextOrNull("month"),
                userId,
                BudgetSql.FirstDay(month)
            );
            var copied = found[0] is { } from ? await AddPlansAsync(session, userId, (from, month)) : 0;

            return new CopiedPlans(copied, found[0], await ReadAsync(session, userId, month));
        });

    private static async Task<MonthBudget> ReadAsync(
        ISqlSession session,
        long userId,
        string month,
        WantedLine? only = null
    )
    {
        var period = await BudgetSql.PeriodAsync(session, userId, month);

        return new MonthBudget(month, period, await BudgetSql.LinesAsync(session, userId, (month, period), only));
    }

    private static async Task RequireCurrencyAsync(ISqlSession session, string currency)
    {
        var found = await session.QueryAsync("SELECT code FROM currencies WHERE code = $1", row => true, currency);
        if (found.Count == 0)
        {
            throw ApiError.Invalid(Reason.CurrencyUnknown, "Unknown currency.");
        }
    }

    private static async Task<long?> EnsureCategoryAsync(ISqlSession session, long userId, string name)
    {
        var stored = await NameStore.Categories.EnsureAsync(session, userId, [name]);

        return stored[WebText.Lower(name)];
    }

    private static async Task<long?> WritePlanAsync(
        ISqlSession session,
        (long UserId, long CategoryId) owner,
        PlanChange change
    )
    {
        var (userId, categoryId) = owner;
        var day = BudgetSql.FirstDay(change.Month);
        var written =
            change.AmountMinor == 0
                ? await session.QueryAsync(
                    """
                    DELETE FROM category_plans
                     WHERE user_id = $1 AND period_month = $2::date AND category_id = $3 AND currency = $4
                     RETURNING id
                    """,
                    row => row.Number("id"),
                    userId,
                    day,
                    categoryId,
                    change.Currency
                )
                : await session.QueryAsync(
                    """
                    INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
                    VALUES ($1, $3, $2::date, $4, $5)
                    ON CONFLICT (user_id, period_month, category_id, currency)
                    DO UPDATE SET amount_minor = EXCLUDED.amount_minor, updated_at = now()
                    RETURNING id
                    """,
                    row => row.Number("id"),
                    userId,
                    day,
                    categoryId,
                    change.Currency,
                    change.AmountMinor
                );

        return written.Count == 0 ? null : written[0];
    }

    private static Task<int> AddPlansAsync(ISqlSession session, long userId, (string From, string To) months) =>
        session.ExecuteAsync(
            """
            INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
            SELECT user_id, category_id, $2::date, currency, amount_minor
              FROM category_plans
             WHERE user_id = $1 AND period_month = $3::date
            ON CONFLICT (user_id, period_month, category_id, currency) DO NOTHING
            """,
            userId,
            BudgetSql.FirstDay(months.To),
            BudgetSql.FirstDay(months.From)
        );

    private static async Task<string> NameOfAsync(ISqlSession session, long userId, long categoryId)
    {
        var names = await session.QueryAsync(
            "SELECT name FROM categories WHERE user_id = $1 AND id = $2",
            row => row.Text("name"),
            userId,
            categoryId
        );

        return names[0];
    }

    /// <summary>Makes a line with no plan and no spend, also for a category that is not stored.</summary>
    private static async Task<BudgetLine> EmptyLineAsync(ISqlSession session, string category, string currency)
    {
        var kinds = await session.QueryAsync(
            "SELECT category_kind($1) AS kind",
            row => CategoryKinds.ParseOrNull(row.TextOrNull("kind")),
            category
        );

        return new BudgetLine(category, kinds[0], currency, PlannedMinor: null, SpentMinor: 0);
    }
}
