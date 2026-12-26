using MoneyFlow.Server.Db;
using MoneyFlow.Server.Periods;

namespace MoneyFlow.Server.Records;

/// <summary>What the rules of a change read of a record that is locked.</summary>
internal sealed record LockedRecord(long Id, long? MoveId, Direction Direction)
{
    public required bool FromSheet { get; init; }

    public required bool FromBank { get; init; }

    public required bool PaidInApp { get; init; }

    public long? StorageId { get; init; }

    public string? Saving { get; init; }
}

/// <summary>What a transaction reads before it writes a record.</summary>
internal static class RecordLocks
{
    private static readonly string LockSql = $"""
        SELECT id, move_id, source_cell_id, direction, storage_id, bank_ref, paid_on, {RecordSql.SavingName} AS saving FROM records
          WHERE user_id = $2
            AND (id = $1 OR move_id = (SELECT move_id FROM records WHERE id = $1 AND user_id = $2))
          ORDER BY id
          FOR UPDATE
        """;

    /// <summary>
    /// Locks the record and, for a leg of a move, the other leg: always in id order, so two requests cannot deadlock.
    /// </summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="id">The record.</param>
    /// <returns>The locked rows; none when the user has no such record.</returns>
    public static Task<IReadOnlyList<LockedRecord>> WithMoveAsync(ISqlSession session, long userId, long id) =>
        session.QueryAsync(LockSql, Read, id, userId);

    /// <summary>Tells whether a record can name an account.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="direction">What its money does.</param>
    /// <param name="category">Its category.</param>
    /// <returns>True for a spend, an income and a transfer into or out of a saving.</returns>
    public static async Task<bool> CanNameStorageAsync(ISqlSession session, Direction direction, string? category)
    {
        if (direction != Direction.Transfer)
        {
            return direction is Direction.Income or Direction.Spend;
        }

        var kinds = await session.QueryAsync(
            "SELECT category_kind($1) AS kind",
            row => CategoryKinds.Parse(row.TextOrNull("kind")),
            category
        );

        return kinds[0] == CategoryKind.Savings;
    }

    private static LockedRecord Read(SqlRow row) =>
        new(row.Number("id"), row.NumberOrNull("move_id"), Directions.Parse(row.Text("direction")))
        {
            FromSheet = !row.IsNull("source_cell_id"),
            FromBank = !row.IsNull("bank_ref"),
            PaidInApp = !row.IsNull("paid_on"),
            StorageId = row.NumberOrNull("storage_id"),
            Saving = row.TextOrNull("saving"),
        };
}
