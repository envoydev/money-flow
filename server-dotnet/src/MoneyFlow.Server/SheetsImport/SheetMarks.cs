using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>
/// The labels that an older import made from the name of a category. The new sheets spell such a label in their own
/// way, and one that no record carries any more goes away.
/// </summary>
internal static class SheetMarks
{
    /// <summary>Finds those labels.</summary>
    /// <param name="scope">The import.</param>
    /// <returns>Their ids.</returns>
    public static Task<IReadOnlyList<long>> ReadAsync(ImportScope scope) =>
        scope.QueryAsync(
            """
            SELECT DISTINCT t.id FROM tags AS t
              JOIN record_tags AS rt ON rt.user_id = t.user_id AND rt.tag_id = t.id
              JOIN records AS r ON r.id = rt.record_id AND r.source_cell_id IS NOT NULL
             WHERE t.user_id = $1 AND t.name = ANY($2::text[])
            """,
            row => row.Number("id"),
            CategoryKinds.Sheet
        );

    /// <summary>Spells such a label as the new sheets do.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="records">The new records.</param>
    /// <returns>A task.</returns>
    public static Task RespellAsync(ImportScope scope, IReadOnlyList<ExtractedRecord> records)
    {
        var spellings = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var tag in records.SelectMany(record => record.Tags).Where(tag => !CategoryKinds.Sheet.Contains(tag)))
        {
            spellings[WebText.Lower(tag)] = tag;
        }

        return scope.ExecuteAsync(
            """
            UPDATE tags AS t SET name = n.name FROM unnest($2::text[]) AS n (name)
             WHERE t.user_id = $1 AND t.name = ANY($3::text[]) AND lower(t.name) = lower(n.name)
            """,
            spellings.Values,
            CategoryKinds.Sheet
        );
    }

    /// <summary>Removes those of the labels that no record carries.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="ids">The labels before the import.</param>
    /// <returns>A task.</returns>
    public static Task RemoveUnusedAsync(ImportScope scope, IReadOnlyList<long> ids) =>
        scope.ExecuteAsync(
            """
            DELETE FROM tags AS t
             WHERE t.user_id = $1 AND t.id = ANY($2::bigint[]) AND t.name = ANY($3::text[])
               AND NOT EXISTS (SELECT 1 FROM record_tags AS rt WHERE rt.tag_id = t.id)
            """,
            ids,
            CategoryKinds.Sheet
        );
}
