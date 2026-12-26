namespace MoneyFlow.Server.Storages;

/// <summary>The SQL rules for what moves the balance of an account. A record is `r`, a start amount `o`.</summary>
internal static class BalanceSql
{
    /// <summary>The key of the wallet in the bank files.</summary>
    public const string WalletKey = "cash";

    /// <summary>What a record adds to its account or takes from it.</summary>
    public const string SignedAmount = """
        CASE WHEN r.direction = 'spend' OR (r.direction = 'transfer' AND r.move_id IS NULL)
             THEN -r.amount_minor ELSE r.amount_minor END
        """;

    /// <summary>The day the money moved: a paid bill keeps the day it was due in `occurred_on`.</summary>
    public const string RecordDay = "COALESCE(r.paid_on, r.occurred_on)";

    /// <summary>
    /// The import counts the cash that a bank gave or took up to the day of that bank's own amount, so a move that the
    /// user typed for the same cash is in the wallet already.
    /// </summary>
    private const string CashOfABank = $"""
        EXISTS (SELECT 1 FROM storages AS wallet
                  JOIN records AS leg ON leg.user_id = r.user_id AND leg.move_id = r.move_id
                                     AND leg.id <> r.id AND leg.currency = r.currency
                  JOIN storage_openings AS bank ON bank.user_id = leg.user_id AND bank.storage_id = leg.storage_id
                                               AND bank.currency = leg.currency
                 WHERE wallet.id = r.storage_id AND wallet.bank_key = '{WalletKey}'
                   AND o.from_bank AND bank.from_bank AND {RecordDay} <= bank.as_of)
        """;

    /// <summary>
    /// The accounts of the user `$1` with their balances on the day `$2`, one row per currency. A record with a basis
    /// only says where its money came from: the incomes beside it are not there, so counting it would make the balance
    /// false. An amount of the bank is the money at the end of its day, one of the user the money at the start of it.
    /// </summary>
    public const string List = $"""
        WITH mine AS (
          SELECT id, name, kind, archived_at IS NOT NULL AS archived FROM storages
           WHERE user_id = $1
           ORDER BY name, id
           LIMIT 100
        ), movements AS (
          SELECT storage_id, currency, amount_minor FROM storage_openings WHERE user_id = $1
          UNION ALL
          SELECT r.storage_id, r.currency, {SignedAmount}
            FROM records r
            LEFT JOIN storage_openings o
              ON o.user_id = r.user_id AND o.storage_id = r.storage_id AND o.currency = r.currency
           WHERE r.user_id = $1 AND r.storage_id IS NOT NULL AND r.storage_basis IS NULL
             AND (o.as_of IS NULL
                  OR (({RecordDay} > o.as_of OR ({RecordDay} = o.as_of AND NOT o.from_bank))
                      AND ($2::date IS NULL OR {RecordDay} <= $2::date)
                      AND NOT {CashOfABank}))
        ), sums AS (
          SELECT storage_id, currency, SUM(amount_minor)::bigint AS amount_minor
            FROM movements
           GROUP BY storage_id, currency
        )
        SELECT m.id, m.name, m.kind, m.archived, s.currency, s.amount_minor, o.as_of, o.from_bank
          FROM mine m
          LEFT JOIN sums s ON s.storage_id = m.id
          LEFT JOIN storage_openings o
            ON o.user_id = $1 AND o.storage_id = m.id AND o.currency = s.currency
         ORDER BY m.name, m.id, s.currency
        """;
}
