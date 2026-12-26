using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Records;

/// <summary>Changes a saved record: its names, its marks and its facts.</summary>
/// <param name="database">The database.</param>
internal sealed class RecordChanges(Database database)
{
    /// <summary>Changes a record.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="id">The record.</param>
    /// <param name="change">The change.</param>
    /// <returns>The record after it.</returns>
    /// <exception cref="ApiError">The change is not allowed.</exception>
    public Task<MoneyRecord> ChangeAsync(long userId, long id, RecordChange change) =>
        database.InTransactionAsync(async session =>
        {
            // A new day sets the period again, so the start day must not change meanwhile.
            await session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR SHARE", userId);
            var locked = await RecordLocks.WithMoveAsync(session, userId, id);
            var row = locked.SingleOrDefault(leg => leg.Id == id) ?? throw RecordRefusals.Missing();
            await CheckAsync(session, userId, row, change);
            var accountOnly =
                change.Correction?.StorageId is not null
                && MarksOf(await RecordStore.ReadAsync(session, userId, id)).SameAfter(change.Marks);
            await WriteAsync(session, userId, row, change);
            await MarkAsync(session, userId, [.. locked.Select(leg => leg.Id)], change.Marks);
            await StampAsync(session, userId, id, accountOnly);

            return await RecordStore.ReadAsync(session, userId, id);
        });

    private static async Task WriteAsync(ISqlSession session, long userId, LockedRecord row, RecordChange change)
    {
        await RecordClassification.WriteAsync(session, userId, row.Id, change.Marks);
        if (change.Correction is { } correction)
        {
            await RecordCorrection.WriteAsync(session, userId, row, correction);
        }
    }

    /// <summary>A change of the account alone does not count as the user naming the record.</summary>
    private static Task<int> StampAsync(ISqlSession session, long userId, long id, bool accountOnly) =>
        session.ExecuteAsync(
            """
            UPDATE records
                      SET user_classified_at = CASE WHEN $3 THEN user_classified_at ELSE now() END,
                          updated_at = now(), version = version + 1
                    WHERE id = $1 AND user_id = $2
            """,
            id,
            userId,
            accountOnly
        );

    private static Marks MarksOf(MoneyRecord record) =>
        new(record.Category, record.Labels, record.Counted, record.CameBack);

    private static async Task CheckAsync(ISqlSession session, long userId, LockedRecord row, RecordChange change)
    {
        var correction = change.Correction;
        // A sheet holds no account, so an import keeps the user's; everything else it would write back.
        if (correction is not null && row.FromSheet && !(row.Saving is null && correction.NamesAccountAtMost))
        {
            throw RecordRefusals.SheetRecord();
        }

        if ((correction is not null || change.Marks.CameBack == true) && row.MoveId is not null)
        {
            throw RecordRefusals.MoveLeg();
        }

        if (row.MoveId is null)
        {
            await CheckPayerAsync(session, userId, row, change);
        }
    }

    private static async Task CheckPayerAsync(ISqlSession session, long userId, LockedRecord row, RecordChange change)
    {
        var category = change.Marks.Category;
        var storageId = change.Correction?.StorageId is { } storage ? storage.Value : row.StorageId;
        if (storageId is not null && !await RecordLocks.CanNameStorageAsync(session, row.Direction, category))
        {
            throw RecordRefusals.StorageNeedsDirection();
        }

        var saving = change.Correction?.Saving is { } named ? named.Value : row.Saving;
        var paid = new PaidRecord(row.Direction, storageId, category, saving);
        if (await SavingRule.RefusalAsync(session, userId, paid) is { } why)
        {
            throw SavingRule.Refused(why);
        }
    }

    /// <summary>Money that came back never counts, and a record that counts again did not come back.</summary>
    private static async Task MarkAsync(ISqlSession session, long userId, long[] ids, Marks marks)
    {
        var counted = marks.CameBack == true ? false : marks.Counted;
        var cameBack = marks.CameBack ?? (counted == true ? false : null);
        if (counted is null && cameBack is null)
        {
            return;
        }

        await session.ExecuteAsync(
            """
            UPDATE records SET counted = coalesce($3, counted), came_back = coalesce($4, came_back)
                  WHERE user_id = $1 AND id = ANY($2::bigint[])
            """,
            userId,
            ids,
            counted,
            cameBack
        );
    }
}
