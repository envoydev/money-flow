namespace MoneyFlow.Server.DataFingerprint;

/// <summary>The parts of everything but the records, read like <see cref="RecordParts" />.</summary>
internal static class LedgerParts
{
    private const string RecordDay = "coalesce((to_jsonb(r) ->> 'paid_on')::DATE, r.occurred_on)";

    /// <summary>The day of a start amount; NULL before migration 0023, as on one with no day.</summary>
    private const string OpeningDay = "(to_jsonb(o) ->> 'as_of')::DATE";

    /// <summary>Who gave a start amount; NULL before migration 0023, as on one from the user.</summary>
    private const string FromBank = "nullif(to_jsonb(o) ->> 'from_bank', 'false')";

    /// <summary>The parts in the order of the printed lines.</summary>
    public static readonly IReadOnlyList<FingerprintQuery> All =
    [
        new(
            "accounts",
            """
            SELECT id, user_id, name, kind, archived_at IS NOT NULL AS archived FROM storages ORDER BY id
            """
        ),
        new(
            "account balances",
            $"""
            SELECT storage_id, currency, sum(amount_minor)::TEXT AS balance
              FROM (SELECT storage_id, currency, amount_minor FROM storage_openings
                    UNION ALL
                    SELECT r.storage_id, r.currency,
                           CASE WHEN r.direction = 'spend' OR (r.direction = 'transfer' AND r.move_id IS NULL)
                                THEN -r.amount_minor ELSE r.amount_minor END
                      FROM records AS r
                      LEFT JOIN storage_openings AS o
                        ON o.storage_id = r.storage_id AND o.currency = r.currency
                     WHERE r.storage_id IS NOT NULL AND to_jsonb(r) ->> 'storage_basis' IS NULL
                       AND ({OpeningDay} IS NULL OR {RecordDay} > {OpeningDay}
                            OR ({RecordDay} = {OpeningDay} AND {FromBank} IS NULL))) AS moved
             GROUP BY storage_id, currency
             ORDER BY storage_id, currency
            """
        ),
        new(
            "start amounts",
            $"""
            SELECT storage_id, currency, amount_minor, {OpeningDay}::TEXT AS as_of, {FromBank} AS from_bank
              FROM storage_openings AS o
             ORDER BY storage_id, currency
            """
        ),
        new(
            "workbook balances",
            """
            SELECT id, user_id, period_start, period_end, kind, label, amount_minor, currency
              FROM balances ORDER BY id
            """
        ),
        new(
            "workbook checks",
            """
            SELECT user_id, file, sheet, cell, status, cached, expected, difference, left_out, reason
              FROM sheet_totals ORDER BY user_id, file, sheet, cell, id
            """
        ),
        new(
            "unsettled cells",
            """
            SELECT id, user_id, file, sheet, cell_range, seen, question, period_start, period_end,
                   dismissed_at IS NOT NULL AS dismissed
              FROM unsettled_cells ORDER BY id
            """
        ),
        new(
            "names of categories and labels",
            """
            SELECT 'category' AS kind, id, user_id, name, to_jsonb(categories) ->> 'icon' AS icon
              FROM categories
            UNION ALL
            SELECT 'label', id, user_id, name, NULL FROM tags
             ORDER BY kind, id
            """
        ),
        new(
            "Ukrainian names",
            """
            SELECT 'category' AS kind, id, to_jsonb(categories) ->> 'name_uk' AS name_uk FROM categories
            UNION ALL
            SELECT 'label', id, to_jsonb(tags) ->> 'name_uk' FROM tags
             ORDER BY kind, id
            """
        ),
        new(
            "Ukrainian texts",
            """
            SELECT user_id, original, uk FROM text_translations ORDER BY user_id, original COLLATE "C"
            """,
            "text_translations"
        ),
        new(
            "plans",
            """
            SELECT user_id, category_id, period_month, currency, amount_minor FROM category_plans ORDER BY id
            """
        ),
        new(
            "savings goals",
            """
            SELECT user_id, category_id, currency, target_minor, due_on FROM savings_goals ORDER BY id
            """,
            "savings_goals"
        ),
        new(
            "emails",
            """
            SELECT user_id, email, confirmed_at IS NOT NULL AS confirmed FROM user_emails ORDER BY id
            """,
            "user_emails"
        ),
        new(
            "settings",
            """
            SELECT id, name, username, period_start_day FROM users ORDER BY id
            """
        ),
    ];
}
