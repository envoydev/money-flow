using MoneyFlow.Server.Db;
using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.Moves;

/// <summary>One end of a move: an account and what leaves or reaches it.</summary>
internal sealed record MoveSide(long StorageId, long AmountMinor, string Currency);

/// <summary>Money to move between two accounts, or between two currencies of one.</summary>
internal sealed record NewMove(string OccurredOn, MoveSide From, MoveSide To);

/// <summary>A move with its two records, the one that takes money first.</summary>
internal sealed record Move(long Id, IReadOnlyList<MoneyRecord> Records);

/// <summary>Writes moves.</summary>
/// <param name="database">The database.</param>
internal sealed class MoveStore(Database database)
{
    private static readonly string AddLegsSql = $"""
        INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id, counted)
        SELECT $1, $2::date, p.period_start, p.period_end, leg.amount_minor, leg.currency, 'transfer', leg.storage_id, $9, FALSE
          FROM period_for($1, $2::date) AS p
         CROSS JOIN (VALUES ($3::bigint, $4::text, $5::bigint), ($6::bigint, $7::text, $8::bigint))
               AS leg (amount_minor, currency, storage_id)
        RETURNING {RecordSql.Columns}
        """;

    /// <summary>Adds a move; both of its records are written, or none.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="input">The move.</param>
    /// <returns>The move.</returns>
    public Task<Move> CreateAsync(long userId, NewMove input) =>
        database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR SHARE", userId);
            var added = await session.QueryAsync(
                "INSERT INTO moves (user_id) VALUES ($1) RETURNING id",
                row => row.Number("id"),
                userId
            );
            var legs = await AddLegsAsync(session, userId, added[0], input);

            return new Move(added[0], [.. legs.OrderBy(leg => leg.AmountMinor)]);
        });

    private static Task<IReadOnlyList<MoneyRecord>> AddLegsAsync(
        ISqlSession session,
        long userId,
        long moveId,
        NewMove input
    ) =>
        session.QueryAsync(
            AddLegsSql,
            row => new MoneyRecord(row),
            userId,
            input.OccurredOn,
            -input.From.AmountMinor,
            input.From.Currency,
            input.From.StorageId,
            input.To.AmountMinor,
            input.To.Currency,
            input.To.StorageId,
            moveId
        );
}
