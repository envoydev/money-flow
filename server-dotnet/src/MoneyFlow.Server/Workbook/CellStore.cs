using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Workbook;

/// <summary>What became of a cell that the import could not read.</summary>
internal enum CellStatus
{
    Open = 0,
    Recorded = 1,
    Dismissed = 2,
}

/// <summary>A cell that a person must settle.</summary>
internal sealed record UnsettledCell(
    long Id,
    string File,
    string Sheet,
    string Cell,
    string? Seen,
    string Question,
    string? PeriodStart,
    string? PeriodEnd,
    CellStatus Status,
    long? RecordId
);

/// <summary>The state of a cell that a transaction holds.</summary>
internal readonly record struct LockedCell(bool Dismissed, bool Recorded);

/// <summary>The unsettled cells of the sheets.</summary>
/// <param name="database">The database.</param>
internal sealed class CellStore(Database database)
{
    private const string Cells = """
        SELECT id, file, sheet, cell_range, seen, question, period_start, period_end, record_id, status FROM (
          SELECT u.id, u.file, u.sheet, u.cell_range, u.seen, u.question, u.period_start, u.period_end,
                 r.id AS record_id,
                 CASE WHEN r.id IS NOT NULL THEN 'recorded'
                      WHEN u.dismissed_at IS NOT NULL THEN 'dismissed'
                      ELSE 'open' END AS status
            FROM unsettled_cells AS u
            LEFT JOIN records AS r ON r.user_id = u.user_id AND r.unsettled_cell_id = u.id
           WHERE u.user_id = $1
        ) AS cell
        """;

    /// <summary>Reads a status by its name.</summary>
    /// <param name="name">The name.</param>
    /// <returns>The status, or null for another text.</returns>
    public static CellStatus? FindStatus(string name) =>
        name switch
        {
            "open" => CellStatus.Open,
            "recorded" => CellStatus.Recorded,
            "dismissed" => CellStatus.Dismissed,
            _ => null,
        };

    /// <summary>
    /// Locks a cell, then looks for its record in a second statement: a statement that waited for the lock still sees
    /// `records` as they were before the other transaction committed.
    /// </summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="id">The cell.</param>
    /// <returns>Its state, or null when the user has no such cell.</returns>
    public static async Task<LockedCell?> LockAsync(ISqlSession session, long userId, long id)
    {
        var cells = await session.QueryAsync(
            """
            SELECT dismissed_at IS NOT NULL AS dismissed
              FROM unsettled_cells WHERE id = $1 AND user_id = $2 FOR UPDATE
            """,
            row => row.Flag("dismissed"),
            id,
            userId
        );
        if (cells.Count == 0)
        {
            return null;
        }

        var records = await session.QueryAsync(
            "SELECT id FROM records WHERE user_id = $1 AND unsettled_cell_id = $2",
            row => row.Number("id"),
            userId,
            id
        );

        return new LockedCell(cells[0], records.Count > 0);
    }

    /// <summary>Lists the cells with one status.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="status">The status.</param>
    /// <param name="after">The last cell of the page before; null for the first page.</param>
    /// <param name="limit">The most cells to read.</param>
    /// <returns>The cells by file, sheet and place.</returns>
    public Task<IReadOnlyList<UnsettledCell>> ListAsync(long userId, CellStatus status, long? after, int limit) =>
        database.QueryAsync(
            $"""
            {Cells}
             WHERE status = $2
               AND ($3::bigint IS NULL OR (file, sheet, cell_range, id) >
                    (SELECT a.file, a.sheet, a.cell_range, a.id FROM unsettled_cells AS a
                      WHERE a.id = $3::bigint AND a.user_id = $1))
             ORDER BY file, sheet, cell_range, id
             LIMIT $4
            """,
            Read,
            userId,
            ApiJson.Name(status),
            after,
            limit
        );

    /// <summary>Finds a cell.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The cell.</param>
    /// <returns>The cell, or null when the user has none.</returns>
    public Task<UnsettledCell?> FindAsync(long userId, long id) => FindAsync(database, userId, id);

    /// <summary>Marks a cell as one that needs no record, or takes the mark back.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The cell.</param>
    /// <param name="dismissed">The mark.</param>
    /// <returns>The cell, or null when the user has none.</returns>
    /// <exception cref="ApiError">A record was made from the cell.</exception>
    public Task<UnsettledCell?> SetDismissedAsync(long userId, long id, bool dismissed) =>
        database.InTransactionAsync(async session =>
        {
            if (await LockAsync(session, userId, id) is not { } locked)
            {
                return null;
            }

            if (locked.Recorded)
            {
                throw ApiError.Clash(Reason.CellHasRecord, "A record was made from this cell; delete it first.");
            }

            await session.ExecuteAsync(
                """
                UPDATE unsettled_cells SET dismissed_at = CASE WHEN $3 THEN now() END, updated_at = now()
                 WHERE id = $1 AND user_id = $2
                """,
                id,
                userId,
                dismissed
            );

            return await FindAsync(session, userId, id);
        });

    private static async Task<UnsettledCell?> FindAsync(ISqlSession session, long userId, long id)
    {
        var rows = await session.QueryAsync($"{Cells} WHERE id = $2", Read, userId, id);

        return rows.SingleOrDefault();
    }

    private static UnsettledCell Read(SqlRow row) =>
        new(
            row.Number("id"),
            FileCheckStore.BaseName(row.Text("file")),
            row.Text("sheet"),
            row.Text("cell_range"),
            row.TextOrNull("seen"),
            row.Text("question"),
            row.DayOrNull("period_start"),
            row.DayOrNull("period_end"),
            FindStatus(row.Text("status")) ?? throw new InvalidOperationException("unknown status of a cell"),
            row.NumberOrNull("record_id")
        );
}
