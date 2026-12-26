using MoneyFlow.Server.Storages;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>The last amount of each bank account and of the wallet.</summary>
internal static class BankBalances
{
    /// <summary>
    /// The wallet starts from a count, and no later figure of a bank holds the cash spends of the sheets, so they come
    /// off here.
    /// </summary>
    private const string WalletSpends = $"""
        SELECT SUM({BalanceSql.SignedAmount})
          FROM records AS r JOIN storages AS wallet ON wallet.id = r.storage_id
         WHERE wallet.bank_key = '{BalanceSql.WalletKey}'
           AND r.user_id = $1 AND r.storage_id = b.storage_id AND r.currency = b.currency
           AND r.storage_basis IS NOT NULL AND COALESCE({BalanceSql.RecordDay}, r.period_start) > b.as_of
        """;

    /// <summary>
    /// Saves the amounts. The newest day wins; an amount that the user typed with no day always stays.
    /// </summary>
    /// <param name="scope">The import.</param>
    /// <param name="accounts">The accounts with their amounts.</param>
    /// <param name="ids">The ids of the accounts by key.</param>
    /// <returns>How many amounts are saved, and how many older ones stay.</returns>
    public static async Task<(int Set, int Kept)> SaveAsync(
        ImportScope scope,
        IReadOnlyList<BankAccount> accounts,
        IReadOnlyDictionary<string, long> ids
    )
    {
        var found = accounts
            .Where(account => account.Balance is not null)
            .Select(account => (StorageId: PaidFromAccounts.IdOf(ids, account.Key), Balance: account.Balance!))
            .ToList();
        var set = await scope.ExecuteAsync(
            $"""
            INSERT INTO storage_openings AS o (user_id, storage_id, currency, amount_minor, as_of, from_bank)
            SELECT $1, b.storage_id, b.currency, b.amount_minor + COALESCE(({WalletSpends}), 0), b.as_of, TRUE
              FROM unnest($2::bigint[], $3::text[], $4::bigint[], $5::date[])
                     AS b (storage_id, currency, amount_minor, as_of)
            ON CONFLICT (storage_id, currency) DO UPDATE
              SET amount_minor = EXCLUDED.amount_minor,
                  as_of = EXCLUDED.as_of,
                  from_bank = TRUE,
                  updated_at = now()
            WHERE o.as_of < EXCLUDED.as_of
               OR (o.from_bank AND o.as_of = EXCLUDED.as_of AND o.amount_minor <> EXCLUDED.amount_minor)
            """,
            found.Select(one => one.StorageId),
            found.Select(one => one.Balance.Currency),
            found.Select(one => one.Balance.AmountMinor),
            found.Select(one => one.Balance.AsOf)
        );

        return (set, found.Count - set);
    }
}
