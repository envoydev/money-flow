using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Storages;

/// <summary>The accounts in the database.</summary>
/// <param name="database">The database.</param>
internal sealed class StorageStore(Database database)
{
    /// <summary>The most accounts of one user; <see cref="BalanceSql.List" /> has the same limit.</summary>
    public const int Max = 100;

    /// <summary>Lists the accounts of a user with their balances.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="today">
    /// The day of the reader: a record of a later day does not yet move an amount that has a day. Null sets no limit.
    /// </param>
    /// <returns>The accounts by name.</returns>
    public async Task<IReadOnlyList<Storage>> ListAsync(long userId, string? today = null)
    {
        var rows = await database.QueryAsync(
            BalanceSql.List,
            row => new ListedRow(
                new Storage(row.Number("id"), row.Text("name"), row.Text("kind"), row.Flag("archived"), []),
                BalanceOf(row)
            ),
            userId,
            today
        );

        return
        [
            .. rows.GroupBy(row => row.Storage.Id)
                .Select(same =>
                    same.First().Storage with
                    {
                        Balances = [.. same.Select(row => row.Balance).OfType<StorageBalance>()],
                    }
                ),
        ];
    }

    /// <summary>Adds an account with its start amounts.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="input">The account.</param>
    /// <returns>The account, or null when the user has the most already.</returns>
    public Task<Storage?> CreateAsync(long userId, NewStorage input) =>
        database.InTransactionAsync<Storage?>(async session =>
        {
            await session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", userId);
            var counted = await session.QueryAsync(
                "SELECT count(*)::bigint AS n FROM storages WHERE user_id = $1",
                row => row.Number("n"),
                userId
            );
            if (counted[0] >= Max)
            {
                return null;
            }

            var added = await session.QueryAsync(
                "INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, $3) RETURNING id",
                row => row.Number("id"),
                userId,
                input.Name,
                input.Kind
            );
            await AddOpeningsAsync(session, userId, added[0], input.Openings);
            var balances = input
                .Openings.OrderBy(opening => opening.Currency, StringComparer.Ordinal)
                .Select(opening => new StorageBalance(opening.Currency, opening.AmountMinor, null, FromBank: false));

            return new Storage(added[0], input.Name, input.Kind, Archived: false, [.. balances]);
        });

    /// <summary>Renames, archives or restores an account.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The account.</param>
    /// <param name="change">What changes.</param>
    /// <returns>False when the user has no such account.</returns>
    public async Task<bool> UpdateAsync(long userId, long id, StorageChange change) =>
        await database.ExecuteAsync(
            """
            UPDATE storages
               SET name = COALESCE($3, name),
                   archived_at = CASE
                     WHEN $4::boolean IS NULL THEN archived_at
                     WHEN $4::boolean THEN COALESCE(archived_at, now())
                     ELSE NULL
                   END,
                   updated_at = now(),
                   version = version + 1
             WHERE user_id = $1 AND id = $2
            """,
            userId,
            id,
            change.Name,
            change.Archived
        ) == 1;

    /// <summary>Deletes an account that no record names.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The account.</param>
    /// <returns>False when the user has no such account.</returns>
    public async Task<bool> DeleteAsync(long userId, long id) =>
        await database.ExecuteAsync("DELETE FROM storages WHERE user_id = $1 AND id = $2", userId, id) == 1;

    private static StorageBalance? BalanceOf(SqlRow row) =>
        row.TextOrNull("currency") is { } currency && row.NumberOrNull("amount_minor") is { } amount
            ? new StorageBalance(currency, amount, row.DayOrNull("as_of"), row.FlagOrNull("from_bank") ?? false)
            : null;

    private static async Task AddOpeningsAsync(
        ISqlSession session,
        long userId,
        long id,
        IReadOnlyList<Opening> openings
    )
    {
        if (openings.Count == 0)
        {
            return;
        }

        await session.ExecuteAsync(
            """
            INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor)
            SELECT $1, $2, opening.currency, opening.amount_minor
              FROM unnest($3::text[], $4::bigint[]) AS opening (currency, amount_minor)
            """,
            userId,
            id,
            openings.Select(opening => opening.Currency),
            openings.Select(opening => opening.AmountMinor)
        );
    }

    private sealed record ListedRow(Storage Storage, StorageBalance? Balance);
}
