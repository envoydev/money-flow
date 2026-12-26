using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.Bills;

/// <summary>When a bill was paid and from where.</summary>
internal sealed record Payment(string PaidOn, long? StorageId, string? Saving);

/// <summary>The bills of a period.</summary>
/// <param name="database">The database.</param>
internal sealed class BillStore(Database database)
{
    private const int Max = 500;

    private static readonly string[] Categories = ["mandatory", "planned", "subscriptions"];

    private static readonly string PaySql = $"""
        UPDATE records
           SET direction = 'spend', paid_on = $3::date, storage_id = $4, storage_basis = NULL,
               saving_id = {SavingRule.IdSql("$2", "$5")}, updated_at = now(), version = version + 1
         WHERE id = $1 AND user_id = $2
        """;

    /// <summary>
    /// Lists the bills of a period. A paid one stays in the list whatever its category, so its payment can be undone.
    /// </summary>
    /// <param name="userId">The user.</param>
    /// <param name="period">The first day of the period.</param>
    /// <param name="today">The day of the reader.</param>
    /// <returns>The bills by day.</returns>
    public Task<IReadOnlyList<Bill>> ListAsync(long userId, string period, string today) =>
        database.QueryAsync(
            $"""
            SELECT {RecordSql.Columns}, paid_on FROM records
             WHERE user_id = $1 AND period_start = $2::date
               AND (direction = 'planned' OR paid_on IS NOT NULL
                    OR {RecordSql.CategoryName} = ANY($3::text[]))
             ORDER BY coalesce(occurred_on, period_end), id
             LIMIT {Max}
            """,
            row => new Bill(row, today),
            userId,
            period,
            Categories
        );

    /// <summary>Marks a bill as paid. A second call answers what the first one did.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The bill.</param>
    /// <param name="payment">The payment.</param>
    /// <returns>The bill.</returns>
    /// <exception cref="ApiError">There is no such bill, or the saving cannot pay it.</exception>
    public Task<Bill> PayAsync(long userId, long id, Payment payment) =>
        database.InTransactionAsync(async session =>
        {
            var bill = await LockAsync(session, userId, id);
            if (!bill.Paid)
            {
                var paid = new PaidRecord(Direction.Spend, payment.StorageId, bill.Category, payment.Saving);
                if (await SavingRule.RefusalAsync(session, userId, paid) is { } why)
                {
                    throw SavingRule.Refused(why);
                }

                await session.ExecuteAsync(PaySql, id, userId, payment.PaidOn, payment.StorageId, payment.Saving);
            }

            return await ReadAsync(session, (userId, id), payment.PaidOn);
        });

    /// <summary>
    /// Makes a paid bill planned again. A planned row never has an account or a saving, so clearing them loses only
    /// what paying it added.
    /// </summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The bill.</param>
    /// <param name="today">The day of the reader.</param>
    /// <returns>The bill.</returns>
    /// <exception cref="ApiError">There is no such bill.</exception>
    public Task<Bill> UndoAsync(long userId, long id, string today) =>
        database.InTransactionAsync(async session =>
        {
            var bill = await LockAsync(session, userId, id);
            if (bill.Paid)
            {
                await session.ExecuteAsync(
                    """
                    UPDATE records
                       SET direction = 'planned', paid_on = NULL, storage_id = NULL, storage_basis = NULL,
                           saving_id = NULL, updated_at = now(), version = version + 1
                     WHERE id = $1 AND user_id = $2
                    """,
                    id,
                    userId
                );
            }

            return await ReadAsync(session, (userId, id), today);
        });

    private static async Task<LockedBill> LockAsync(ISqlSession session, long userId, long id)
    {
        // An import holds this row, and must not read the bill before a payment it would then lose.
        await session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR SHARE", userId);
        var found = await session.QueryAsync(
            $"""
            SELECT direction = 'planned' AS planned, paid_on IS NOT NULL AS paid, {RecordSql.CategoryName} AS category
              FROM records WHERE id = $1 AND user_id = $2 FOR UPDATE
            """,
            row => new LockedBill(row.Flag("planned"), row.Flag("paid"), row.TextOrNull("category")),
            id,
            userId
        );
        if (found.Count == 0)
        {
            throw ApiError.Missing(Reason.RecordMissing, "No such record.");
        }

        return found[0].Planned || found[0].Paid
            ? found[0]
            : throw ApiError.Clash(Reason.BillNotPlanned, "This record was never planned.");
    }

    private static async Task<Bill> ReadAsync(ISqlSession session, (long UserId, long Id) key, string today)
    {
        var rows = await session.QueryAsync(
            $"SELECT {RecordSql.Columns}, paid_on FROM records WHERE id = $1 AND user_id = $2",
            row => new Bill(row, today),
            key.Id,
            key.UserId
        );

        return rows[0];
    }

    private sealed record LockedBill(bool Planned, bool Paid, string? Category);
}
