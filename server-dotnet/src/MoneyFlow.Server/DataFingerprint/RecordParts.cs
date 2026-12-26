namespace MoneyFlow.Server.DataFingerprint;

/// <summary>
/// The parts of the records. A column added after migration 0011 is read through `to_jsonb`, which gives NULL where it
/// does not exist yet, so the same command runs before and after an update.
/// </summary>
internal static class RecordParts
{
    /// <summary>An import gives a sheet's rows new ids, so these parts name a row by its cell in the sheet.</summary>
    private const string Cell = "coalesce(sc.extract_id, 'app ' || r.id)";

    private const string FromCells = "records AS r LEFT JOIN source_cells AS sc ON sc.id = r.source_cell_id";

    /// <summary>NULL for a record with no mark, as before migration 0018.</summary>
    private const string CameBack = "nullif(to_jsonb(r) ->> 'came_back', 'false')";

    /// <summary>The saving by its name, as the category is; NULL before migration 0021.</summary>
    private const string Saving = "(SELECT s.name FROM categories AS s WHERE s.id::TEXT = to_jsonb(r) ->> 'saving_id')";

    /// <summary>The parts in the order of the printed lines.</summary>
    public static readonly IReadOnlyList<FingerprintQuery> All =
    [
        new(
            "records",
            $"""
            SELECT r.id, r.user_id, r.occurred_on, r.period_start, r.period_end, r.amount_minor, r.currency,
                   r.direction, c.name AS category, r.storage_id, r.move_id, r.label, r.counted,
                   r.source_cell_id, extract(EPOCH FROM r.user_classified_at)::TEXT AS classified_at,
                   to_jsonb(r) ->> 'paid_on' AS paid_on, to_jsonb(r) ->> 'bank_ref' AS bank_ref,
                   {CameBack} AS came_back, {Saving} AS saving,
                   to_jsonb(r) ->> 'storage_basis' AS storage_basis
              FROM records AS r LEFT JOIN categories AS c ON c.id = r.category_id
             ORDER BY r.id
            """
        ),
        new(
            "record labels",
            """
            SELECT rt.record_id, t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
             ORDER BY rt.record_id, t.id
            """
        ),
        new(
            "record flags",
            """
            SELECT record_id, flag FROM record_flags ORDER BY record_id, flag
            """
        ),
        new(
            "records by sheet cell",
            $"""
            SELECT {Cell} AS cell, r.user_id, r.occurred_on, r.period_start, r.period_end, r.amount_minor,
                   r.currency, r.direction, c.name AS category, r.storage_id, r.move_id, r.label, r.counted,
                   extract(EPOCH FROM r.user_classified_at)::TEXT AS classified_at,
                   to_jsonb(r) ->> 'paid_on' AS paid_on, to_jsonb(r) ->> 'bank_ref' AS bank_ref,
                   {CameBack} AS came_back, {Saving} AS saving,
                   to_jsonb(r) ->> 'storage_basis' AS storage_basis
              FROM {FromCells} LEFT JOIN categories AS c ON c.id = r.category_id
             ORDER BY cell
            """
        ),
        new(
            "labels by sheet cell",
            $"""
            SELECT {Cell} AS cell, t.name
              FROM {FromCells} JOIN record_tags AS rt ON rt.record_id = r.id JOIN tags AS t ON t.id = rt.tag_id
             ORDER BY cell, t.name
            """
        ),
        new(
            "flags by sheet cell",
            $"""
            SELECT {Cell} AS cell, f.flag FROM {FromCells} JOIN record_flags AS f ON f.record_id = r.id
             ORDER BY cell, f.flag
            """
        ),
        new(
            "workbook balances by sheet cell",
            """
            SELECT coalesce(sc.extract_id, 'app ' || b.id) AS cell, b.user_id, b.period_start, b.period_end,
                   b.kind, b.label, b.amount_minor, b.currency
              FROM balances AS b LEFT JOIN source_cells AS sc ON sc.id = b.source_cell_id
             ORDER BY cell
            """
        ),
        new(
            "period totals",
            """
            SELECT user_id, period_start, currency, direction, counted, sum(amount_minor)::TEXT AS total
              FROM records
             GROUP BY user_id, period_start, currency, direction, counted
             ORDER BY user_id, period_start, currency, direction, counted
            """
        ),
    ];
}
