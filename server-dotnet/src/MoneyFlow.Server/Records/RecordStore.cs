using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Workbook;

namespace MoneyFlow.Server.Records;

/// <summary>Lists, adds and deletes records.</summary>
/// <param name="database">The database.</param>
internal sealed class RecordStore(Database database)
{
    private static readonly string InsertSql = $"""
        INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label, storage_id, unsettled_cell_id, counted, came_back, saving_id)
               SELECT $1, $2, p.period_start, p.period_end, $3, $4, $5, $6, $7, $8, $9, $10,
                      {SavingRule.IdSql("$1", "$11")}
                 FROM period_for($1, $2) AS p
               RETURNING id
        """;

    /// <summary>Reads one page of records, the newest first.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="query">Which page.</param>
    /// <returns>The records, one more than the page holds when there is another page.</returns>
    public Task<IReadOnlyList<MoneyRecord>> ListAsync(long userId, ListQuery query)
    {
        var condition = new RecordFilterSql(userId, query.Filter);
        var page = After(condition, query.After);
        var limit = condition.Bind(query.Limit + 1);

        return database.QueryAsync(
            $"""
            SELECT {RecordSql.Columns} FROM records
                  WHERE {condition.Where}
                    {page}
                  ORDER BY period_start DESC, coalesce(occurred_on, period_start) DESC, id DESC
                  LIMIT {limit}
            """,
            row => new MoneyRecord(row),
            condition.Values
        );
    }

    /// <summary>Finds a record.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The record.</param>
    /// <returns>The record, or null when the user has none.</returns>
    public Task<MoneyRecord?> FindAsync(long userId, long id) => FindAsync(database, userId, id);

    /// <summary>Finds a record inside a transaction.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="id">The record.</param>
    /// <returns>The record, or null when the user has none.</returns>
    public static async Task<MoneyRecord?> FindAsync(ISqlSession session, long userId, long id)
    {
        var rows = await session.QueryAsync(
            $"SELECT {RecordSql.Columns} FROM records WHERE id = $1 AND user_id = $2",
            row => new MoneyRecord(row),
            id,
            userId
        );

        return rows.SingleOrDefault();
    }

    /// <summary>Reads a record that the transaction holds.</summary>
    /// <inheritdoc cref="FindAsync(ISqlSession, long, long)" />
    /// <exception cref="InvalidOperationException">It is gone.</exception>
    public static async Task<MoneyRecord> ReadAsync(ISqlSession session, long userId, long id) =>
        await FindAsync(session, userId, id) ?? throw new InvalidOperationException("a locked record is gone");

    /// <summary>Adds a record.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="input">The record.</param>
    /// <returns>The record.</returns>
    /// <exception cref="ApiError">A rule of the stored data is broken.</exception>
    public Task<MoneyRecord> CreateAsync(long userId, NewRecord input) =>
        database.InTransactionAsync(async session =>
        {
            await CheckPayerAsync(session, userId, input);
            await session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR SHARE", userId);
            if (input.UnsettledCellId is { } cellId)
            {
                await CheckCellAsync(session, userId, cellId);
            }

            var id = await InsertAsync(session, userId, input);
            await RecordClassification.WriteAsync(session, userId, id, input.Marks);

            return await ReadAsync(session, userId, id);
        });

    /// <summary>Deletes a record; a leg of a move takes the whole move with it.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The record.</param>
    /// <returns>The move that went with it, or null.</returns>
    /// <exception cref="ApiError">There is no such record, or it is from a sheet.</exception>
    public Task<long?> DeleteAsync(long userId, long id) =>
        database.InTransactionAsync(async session =>
        {
            var locked = await RecordLocks.WithMoveAsync(session, userId, id);
            var row = locked.SingleOrDefault(leg => leg.Id == id) ?? throw RecordRefusals.Missing();
            // The next import would load the row again.
            if (row.FromSheet)
            {
                throw RecordRefusals.SheetRecord();
            }

            if (row.MoveId is { } moveId)
            {
                await session.ExecuteAsync("DELETE FROM moves WHERE id = $1 AND user_id = $2", moveId, userId);
            }
            else
            {
                await session.ExecuteAsync("DELETE FROM records WHERE id = $1 AND user_id = $2", id, userId);
            }

            return row.MoveId;
        });

    private static string After(RecordFilterSql condition, RecordPosition? after) =>
        after is null
            ? string.Empty
            : $"""
                AND (period_start, coalesce(occurred_on, period_start), id)
                             < ({condition.Bind(after.PeriodStart)}::date, {condition.Bind(
                after.Day
            )}::date, {condition.Bind(after.Id)}::bigint)
                """;

    private static async Task CheckPayerAsync(ISqlSession session, long userId, NewRecord input)
    {
        var category = input.Marks.Category;
        if (input.StorageId is not null && !await RecordLocks.CanNameStorageAsync(session, input.Direction, category))
        {
            throw RecordRefusals.StorageNeedsDirection();
        }

        var paid = new PaidRecord(input.Direction, input.StorageId, category, input.Saving);
        if (await SavingRule.RefusalAsync(session, userId, paid) is { } why)
        {
            throw SavingRule.Refused(why);
        }
    }

    private static async Task CheckCellAsync(ISqlSession session, long userId, long cellId)
    {
        var cell = await CellStore.LockAsync(session, userId, cellId)
            ?? throw ApiError.Missing(Reason.CellMissing, "No such sheet cell.");
        if (cell.Dismissed || cell.Recorded)
        {
            throw ApiError.Clash(Reason.CellSettled, "This sheet cell is already settled.");
        }
    }

    private static async Task<long> InsertAsync(ISqlSession session, long userId, NewRecord input)
    {
        var cameBack = input.Marks.CameBack ?? false;
        var ids = await session.QueryAsync(
            InsertSql,
            row => row.Number("id"),
            userId,
            input.OccurredOn,
            input.AmountMinor,
            input.Currency,
            ApiJson.Name(input.Direction),
            input.Note,
            input.StorageId,
            input.UnsettledCellId,
            (input.Marks.Counted ?? true) && !cameBack,
            cameBack,
            input.Saving
        );

        return ids.Count == 1 ? ids[0] : throw new InvalidOperationException("record insert returned no row");
    }
}
