using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Periods;

namespace MoneyFlow.Server.Savings;

/// <summary>How much to save, and by which day.</summary>
internal sealed record Goal(long TargetMinor, string? DueOn);

/// <summary>What a saving or a set-aside list holds in one currency.</summary>
/// <param name="Category">Its name.</param>
/// <param name="Kind">A saving or a pot.</param>
/// <param name="Currency">Null for a saving that holds no money and no goal yet.</param>
/// <param name="SavedMinor">Null for a pot: the sheets never say what a pot held at the start.</param>
/// <param name="DepositsMinor">What came in during the period.</param>
/// <param name="WithdrawalsMinor">What went out during the period.</param>
/// <param name="Goal">The goal, or null.</param>
internal sealed record SavingsLine(
    string Category,
    CategoryKind Kind,
    string? Currency,
    long? SavedMinor,
    long DepositsMinor,
    long WithdrawalsMinor,
    Goal? Goal
);

/// <summary>What names a goal: a saving in any case and a currency.</summary>
internal readonly record struct GoalKey(string Category, string Currency);

/// <summary>A goal that is stored now.</summary>
internal sealed record SetGoal(long CategoryId, Goal Goal);

/// <summary>The savings, the set-aside lists and their goals.</summary>
/// <param name="database">The database.</param>
internal sealed class SavingsStore(Database database)
{
    /// <summary>
    /// Saved is the money carried into the latest period that has a carry-over, plus the moves from that period on: a
    /// carry-over already holds every older move. A spend takes money out of its own list and out of the saving that
    /// paid it. A leg of a move between accounts counts in no saving, as in the sums of the records.
    /// </summary>
    private const string ListSql = """
        WITH kept AS (
          SELECT id, name, kind FROM categories
           WHERE user_id = $1 AND kind IN ('savings', 'pot')
        ),
        moved AS (
          SELECT k.id AS category_id, r.currency, r.period_start, r.direction = 'carry_over' AS carried,
                 CASE WHEN r.direction = 'spend' THEN -r.amount_minor ELSE r.amount_minor END AS minor
            FROM records AS r
            JOIN kept AS k ON k.id IN (r.category_id, r.saving_id)
           WHERE r.user_id = $1 AND r.direction <> 'planned' AND r.move_id IS NULL
             AND r.period_start <= $2::date
        ),
        carried AS (
          SELECT category_id, currency, max(period_start) AS since
            FROM moved WHERE carried GROUP BY category_id, currency
        ),
        sums AS (
          SELECT m.category_id, m.currency,
                 coalesce(sum(m.minor) FILTER (
                   WHERE (c.since IS NULL OR m.period_start >= c.since)), 0)::BIGINT AS saved,
                 coalesce(sum(m.minor) FILTER (
                   WHERE NOT m.carried AND m.period_start = $2::date AND m.minor > 0), 0)::BIGINT AS deposits,
                 coalesce(-sum(m.minor) FILTER (
                   WHERE NOT m.carried AND m.period_start = $2::date AND m.minor < 0), 0)::BIGINT AS withdrawals
            FROM moved AS m
            LEFT JOIN carried AS c ON c.category_id = m.category_id AND c.currency = m.currency
           GROUP BY m.category_id, m.currency
        ),
        goals AS (
          SELECT category_id, currency, target_minor, due_on FROM savings_goals WHERE user_id = $1
        ),
        lines AS (
          SELECT coalesce(s.category_id, g.category_id) AS category_id,
                 coalesce(s.currency, g.currency) AS currency,
                 s.saved, s.deposits, s.withdrawals, g.target_minor, g.due_on
            FROM sums AS s
            FULL JOIN goals AS g ON g.category_id = s.category_id AND g.currency = s.currency
        )
        SELECT k.name AS category, k.kind, l.currency, coalesce(l.saved, 0)::BIGINT AS saved,
               coalesce(l.deposits, 0)::BIGINT AS deposits,
               coalesce(l.withdrawals, 0)::BIGINT AS withdrawals, l.target_minor, l.due_on
          FROM kept AS k
          LEFT JOIN lines AS l ON l.category_id = k.id
         ORDER BY k.kind = 'savings' DESC, lower(k.name), l.currency
        """;

    /// <summary>Lists what each saving and set-aside list holds in a period.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="period">The first day of the period.</param>
    /// <returns>The savings, then the pots, each by name.</returns>
    public Task<IReadOnlyList<SavingsLine>> ListAsync(long userId, string period) =>
        database.QueryAsync(ListSql, ReadLine, userId, period);

    /// <summary>Sets a goal, or replaces the one that is there.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="key">Which goal.</param>
    /// <param name="goal">What to save.</param>
    /// <returns>The stored goal.</returns>
    /// <exception cref="ApiError">The user has no such category, or it is no saving and no pot.</exception>
    public async Task<SetGoal> SetGoalAsync(long userId, GoalKey key, Goal goal)
    {
        var categoryId = await FindKeptAsync(userId, key.Category);
        var saved = await database.QueryAsync(
            """
            INSERT INTO savings_goals (user_id, category_id, currency, target_minor, due_on)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (user_id, category_id, currency)
            DO UPDATE SET target_minor = EXCLUDED.target_minor, due_on = EXCLUDED.due_on, updated_at = now()
            RETURNING target_minor, due_on
            """,
            row => new Goal(row.Number("target_minor"), row.DayOrNull("due_on")),
            userId,
            categoryId,
            key.Currency,
            goal.TargetMinor,
            goal.DueOn
        );

        return new SetGoal(categoryId, saved[0]);
    }

    /// <summary>Removes a goal.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="key">Which goal.</param>
    /// <returns>The category of the goal; null when there was none.</returns>
    public async Task<long?> RemoveGoalAsync(long userId, GoalKey key)
    {
        var removed = await database.QueryAsync(
            """
            DELETE FROM savings_goals AS g USING categories AS c
             WHERE g.user_id = $1 AND g.currency = $3
               AND c.user_id = g.user_id AND c.id = g.category_id AND lower(c.name) = lower($2)
             RETURNING g.category_id
            """,
            row => row.Number("category_id"),
            userId,
            key.Category,
            key.Currency
        );

        return removed.Count == 0 ? null : removed[0];
    }

    private async Task<long> FindKeptAsync(long userId, string category)
    {
        var found = await database.QueryAsync(
            "SELECT id, kind FROM categories WHERE user_id = $1 AND lower(name) = lower($2)",
            row => (Id: row.Number("id"), Kind: CategoryKinds.Parse(row.Text("kind"))),
            userId,
            category
        );
        if (found.Count == 0)
        {
            throw ApiError.Missing(Reason.CategoryMissing, "No such category.");
        }

        return found[0].Kind is CategoryKind.Savings or CategoryKind.Pot
            ? found[0].Id
            : throw ApiError.Invalid(Reason.CategoryNotSavings, "Only savings and pots can have a goal.");
    }

    private static SavingsLine ReadLine(SqlRow row)
    {
        var kind = CategoryKinds.Parse(row.Text("kind"));

        return new SavingsLine(
            row.Text("category"),
            kind,
            row.TextOrNull("currency"),
            kind == CategoryKind.Savings ? row.Number("saved") : null,
            row.Number("deposits"),
            row.Number("withdrawals"),
            row.NumberOrNull("target_minor") is { } target ? new Goal(target, row.DayOrNull("due_on")) : null
        );
    }
}
