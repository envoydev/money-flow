namespace MoneyFlow.Server.SheetsImport;

/// <summary>The account that a record gets.</summary>
/// <param name="RecordId">The record.</param>
/// <param name="StorageId">The account; null for one that the user cleared.</param>
/// <param name="Basis">Who says so.</param>
internal sealed record NamedAccount(long RecordId, long? StorageId, string Basis);

/// <summary>Names the account that paid each spend.</summary>
internal static class PaidFromAccounts
{
    /// <summary>Fills only a record that nothing else has paid, so the first word on it stays.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="named">The records with their accounts.</param>
    /// <returns>A task.</returns>
    public static Task NameAsync(ImportScope scope, IReadOnlyList<NamedAccount> named) =>
        scope.ExecuteAsync(
            """
            UPDATE records AS r
               SET storage_id = k.storage_id, storage_basis = k.basis
              FROM unnest($2::bigint[], $3::bigint[], $4::text[]) AS k (record_id, storage_id, basis)
             WHERE r.id = k.record_id AND r.user_id = $1
               AND r.direction IN ('income', 'spend', 'transfer')
               AND r.storage_id IS NULL AND r.storage_basis IS NULL
               AND r.saving_id IS NULL AND r.paid_on IS NULL
            """,
            named.Select(one => one.RecordId),
            named.Select(one => one.StorageId),
            named.Select(one => one.Basis)
        );

    /// <summary>
    /// Names the account of each spend that has none yet, and sets the balances of the banks and the wallet.
    /// </summary>
    /// <param name="scope">The import.</param>
    /// <param name="paidFrom">What the banks say.</param>
    /// <param name="records">The new records.</param>
    /// <returns>What it did to the accounts.</returns>
    public static async Task<AccountCounts> LoadAsync(ImportScope scope, PaidFrom paidFrom, ImportedRecords records)
    {
        var matchedByName = await ClaimByNameAsync(scope, paidFrom.Accounts);
        var accounts = await EnsureAsync(scope, paidFrom.Accounts);
        var spends = paidFrom.Spends.Where(spend => spend.Account is not null && spend.Basis is not null);
        await NameAsync(
            scope,
            [
                .. spends.Select(spend => new NamedAccount(
                    records.IdOf(spend.RecordId),
                    IdOf(accounts, spend.Account!),
                    spend.Basis!
                )),
            ]
        );
        await NameBankRowsAsync(scope, paidFrom.BankRows, accounts);
        var (set, kept) = await BankBalances.SaveAsync(scope, paidFrom.Accounts, accounts);

        return new AccountCounts(matchedByName, set, kept);
    }

    /// <summary>Counts the spends of a user by who says what paid them.</summary>
    /// <param name="scope">The import.</param>
    /// <returns>The counts.</returns>
    public static async Task<PaidFromCounts> CountAsync(ImportScope scope)
    {
        var rows = await scope.QueryAsync(
            """
            SELECT count(*) FILTER (WHERE storage_basis = 'bank') AS bank,
                   count(*) FILTER (WHERE storage_basis = 'guess') AS guess,
                   count(*) FILTER (WHERE storage_id IS NOT NULL
                                      AND storage_basis IS DISTINCT FROM 'bank'
                                      AND storage_basis IS DISTINCT FROM 'guess') AS chosen,
                   count(*) FILTER (WHERE saving_id IS NOT NULL) AS saving,
                   count(*) FILTER (WHERE storage_id IS NULL AND saving_id IS NULL) AS none
              FROM records
             WHERE user_id = $1 AND direction = 'spend'
            """,
            row => new PaidFromCounts(
                (int)row.Number("bank"),
                (int)row.Number("guess"),
                (int)row.Number("chosen"),
                (int)row.Number("saving"),
                (int)row.Number("none")
            )
        );

        return rows[0];
    }

    /// <summary>Finds the id of an account of the banks.</summary>
    /// <param name="accounts">The ids by key.</param>
    /// <param name="key">The key.</param>
    /// <returns>The id.</returns>
    public static long IdOf(IReadOnlyDictionary<string, long> accounts, string key) =>
        Tracked.Find(accounts, key, "an account of the banks");

    /// <summary>Gives a key of the banks to an account of the user that has its name and no key.</summary>
    private static Task<int> ClaimByNameAsync(ImportScope scope, IReadOnlyList<BankAccount> accounts) =>
        scope.ExecuteAsync(
            """
            UPDATE storages AS s
               SET bank_key = found.key, updated_at = now(), version = s.version + 1
              FROM (SELECT DISTINCT ON (a.key) a.key, own.id
                      FROM unnest($2::text[], $3::text[]) AS a (key, name)
                      JOIN storages AS own ON own.user_id = $1 AND own.bank_key IS NULL
                                          AND lower(own.name) = lower(a.name)
                     WHERE NOT EXISTS (SELECT 1 FROM storages AS known
                                        WHERE known.user_id = $1 AND known.bank_key = a.key)
                     ORDER BY a.key, own.name = a.name DESC, own.id) AS found
             WHERE s.user_id = $1 AND s.id = found.id
            """,
            accounts.Select(account => account.Key),
            accounts.Select(account => account.Name)
        );

    private static async Task<IReadOnlyDictionary<string, long>> EnsureAsync(
        ImportScope scope,
        IReadOnlyList<BankAccount> accounts
    )
    {
        await scope.ExecuteAsync(
            """
            INSERT INTO storages (user_id, name, kind, bank_key, archived_at)
            SELECT $1, a.name, a.kind, a.key, CASE WHEN a.closed THEN now() END
              FROM unnest($2::text[], $3::text[], $4::text[], $5::boolean[]) AS a (key, name, kind, closed)
            ON CONFLICT (user_id, bank_key) DO NOTHING
            """,
            accounts.Select(account => account.Key),
            accounts.Select(account => account.Name),
            accounts.Select(account => account.Kind),
            accounts.Select(account => account.Closed)
        );
        var rows = await scope.QueryAsync(
            "SELECT bank_key AS key, id FROM storages WHERE user_id = $1 AND bank_key = ANY($2::text[])",
            row => (Key: row.Text("key"), Id: row.Number("id")),
            accounts.Select(account => account.Key)
        );

        return rows.ToDictionary(row => row.Key, row => row.Id, StringComparer.Ordinal);
    }

    /// <summary>The import may write its own earlier word again; an account or 'No account' of the user stays.</summary>
    private static Task<int> NameBankRowsAsync(
        ImportScope scope,
        IReadOnlyList<PaidBankRow> bankRows,
        IReadOnlyDictionary<string, long> accounts
    ) =>
        scope.ExecuteAsync(
            """
            UPDATE records AS r
               SET storage_id = k.storage_id, storage_basis = k.basis, updated_at = now(), version = r.version + 1
              FROM unnest($2::text[], $3::bigint[], $4::text[]) AS k (bank_ref, storage_id, basis)
             WHERE r.user_id = $1 AND r.bank_ref = k.bank_ref AND r.direction = 'spend'
               AND r.saving_id IS NULL
               AND (r.storage_basis = 'bank' OR (r.storage_basis IS NULL AND r.storage_id IS NULL))
               AND (r.storage_id, r.storage_basis) IS DISTINCT FROM (k.storage_id, k.basis)
            """,
            bankRows.Select(row => row.BankRef),
            bankRows.Select(row => IdOf(accounts, row.Account)),
            bankRows.Select(row => row.Basis)
        );
}
