using MoneyFlow.Server.Db;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.BankAdd;

/// <summary>The payments to add.</summary>
/// <param name="Rows">The payments of the file.</param>
/// <param name="DryRun">Whether they are only counted.</param>
/// <param name="KeepBoth">Whether one that may be typed in the app is added too.</param>
internal sealed record BankLoad(IReadOnlyList<BankRow> Rows, bool DryRun, bool KeepBoth);

/// <summary>A payment and the app records that may be the same purchase.</summary>
/// <param name="Position">Its position in the file, from 1.</param>
/// <param name="RecordIds">The records.</param>
internal sealed record TypedInApp(int Position, IReadOnlyList<long> RecordIds);

/// <summary>What a load of payments did.</summary>
internal sealed record AddedPayments(int Added, int AlreadyThere, IReadOnlyList<TypedInApp> TypedInApp);

/// <summary>Adds payments of the bank as app records, each once.</summary>
internal static class BankRowStore
{
    private const string SpendCategory = "daily";
    private const long SameAmountMinor = 100;
    private const long SamePurchaseDays = 3;

    /// <summary>Adds the payments that the user does not have yet, all of them or none.</summary>
    /// <param name="database">The database.</param>
    /// <param name="username">The normalized name of the user.</param>
    /// <param name="load">The payments.</param>
    /// <returns>The counts, or null when there is no such user.</returns>
    public static Task<AddedPayments?> AddAsync(Database database, string username, BankLoad load) =>
        database.InTransactionAsync(async session =>
        {
            var users = await session.QueryAsync(
                "SELECT id FROM users WHERE username = $1 FOR SHARE",
                row => row.Number("id"),
                username
            );

            return users.Count == 0 ? null : await AddAsync(session, users[0], load);
        });

    private static async Task<AddedPayments> AddAsync(ISqlSession session, long userId, BankLoad load)
    {
        var stored = await StoredRefsAsync(session, userId, load.Rows);
        var typed = load.KeepBoth
            ? new Dictionary<string, IReadOnlyList<long>>(StringComparer.Ordinal)
            : await TypedRecordsAsync(session, userId, load.Rows);
        var missing = load.Rows.Index().Where(at => !stored.Contains(at.Item.BankRef)).ToList();
        var toAdd = missing.Select(at => at.Item).Where(row => !typed.ContainsKey(row.BankRef)).ToList();
        if (!load.DryRun && toAdd.Count > 0)
        {
            await InsertAsync(session, userId, toAdd);
        }

        return new AddedPayments(
            toAdd.Count,
            load.Rows.Count - missing.Count,
            [
                .. missing
                    .Where(at => typed.ContainsKey(at.Item.BankRef))
                    .Select(at => new TypedInApp(at.Index + 1, typed[at.Item.BankRef])),
            ]
        );
    }

    private static async Task<HashSet<string>> StoredRefsAsync(
        ISqlSession session,
        long userId,
        IReadOnlyList<BankRow> rows
    )
    {
        var found = await session.QueryAsync(
            "SELECT bank_ref FROM records WHERE user_id = $1 AND bank_ref = ANY($2::text[])",
            row => row.Text("bank_ref"),
            userId,
            rows.Select(row => row.BankRef)
        );

        return found.ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>App records with no bank id that are near a payment in day and amount, by its bank id.</summary>
    private static async Task<Dictionary<string, IReadOnlyList<long>>> TypedRecordsAsync(
        ISqlSession session,
        long userId,
        IReadOnlyList<BankRow> rows
    )
    {
        var found = await session.QueryAsync(
            """
            SELECT b.bank_ref, array_agg(r.id ORDER BY r.id) AS ids
              FROM unnest($2::text[], $3::date[], $4::bigint[], $5::text[]) AS b (bank_ref, day, amount_minor, currency)
              JOIN records AS r
                ON r.user_id = $1
               AND r.source_cell_id IS NULL
               AND r.bank_ref IS NULL
               AND r.currency = b.currency
               AND abs(r.amount_minor - b.amount_minor) <= $6
               AND abs(coalesce(r.paid_on, r.occurred_on) - b.day) <= $7
             GROUP BY b.bank_ref
            """,
            row => (BankRef: row.Text("bank_ref"), Ids: row.Numbers("ids")),
            userId,
            rows.Select(row => row.BankRef),
            rows.Select(row => row.Day),
            rows.Select(row => row.AmountMinor),
            rows.Select(row => row.Currency),
            SameAmountMinor,
            SamePurchaseDays
        );

        return found.ToDictionary(row => row.BankRef, row => row.Ids, StringComparer.Ordinal);
    }

    private static async Task InsertAsync(ISqlSession session, long userId, List<BankRow> rows)
    {
        var categories = await NameStore.Categories.EnsureAsync(session, userId, [SpendCategory]);
        var labels = await NameStore.Labels.EnsureAsync(session, userId, rows.SelectMany(row => row.Labels));
        foreach (var row in rows)
        {
            long? category = row.Direction == BankRow.Spend ? categories[SpendCategory] : null;
            var id = await InsertAsync(session, new NewPayment(userId, category, row));
            await session.ExecuteAsync(
                "INSERT INTO record_tags (user_id, record_id, tag_id) SELECT $1, $2, unnest($3::bigint[])",
                userId,
                id,
                row.Labels.Select(label => labels[WebText.Lower(label)])
            );
        }
    }

    private static async Task<long> InsertAsync(ISqlSession session, NewPayment payment)
    {
        var row = payment.Row;
        var ids = await session.QueryAsync(
            """
            INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor, currency,
                                 direction, label, bank_ref)
            SELECT $1, $2, $3, p.period_start, p.period_end, $4, $5, $6, $7, $8
              FROM period_for($1, $3) AS p
            RETURNING id
            """,
            inserted => inserted.Number("id"),
            payment.UserId,
            payment.CategoryId,
            row.Day,
            row.AmountMinor,
            row.Currency,
            row.Direction,
            row.Note,
            row.BankRef
        );

        return ids.Count == 1 ? ids[0] : throw new InvalidOperationException("record insert returned no row");
    }

    private sealed record NewPayment(long UserId, long? CategoryId, BankRow Row);
}
