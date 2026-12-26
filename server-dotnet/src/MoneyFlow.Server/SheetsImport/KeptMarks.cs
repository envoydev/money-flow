using MoneyFlow.Server.Names;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Puts the category, the labels and the marks of the user back on the new records.</summary>
internal static class KeptMarks
{
    /// <summary>Puts them back.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="classified">The marks, with the ids of the new sheets.</param>
    /// <param name="records">The new records.</param>
    /// <returns>A task.</returns>
    public static async Task RestoreAsync(
        ImportScope scope,
        IReadOnlyList<Classification> classified,
        ImportedRecords records
    )
    {
        if (classified.Count == 0)
        {
            return;
        }

        await RestoreCategoriesAsync(scope, classified, records);
        await scope.ExecuteAsync(
            "DELETE FROM record_tags WHERE user_id = $1 AND record_id = ANY($2::bigint[])",
            classified.Select(mark => records.IdOf(mark.ExtractId))
        );
        await RestoreLabelsAsync(scope, classified, records);
    }

    private static async Task RestoreCategoriesAsync(
        ImportScope scope,
        IReadOnlyList<Classification> classified,
        ImportedRecords records
    )
    {
        var ids = await NameStore.Categories.EnsureAsync(
            scope.Session,
            scope.UserId,
            classified.Select(mark => mark.Category).OfType<string>()
        );
        await scope.ExecuteAsync(
            """
            UPDATE records AS r
               SET category_id = k.category_id, user_classified_at = k.classified_at, counted = k.counted,
                   came_back = k.came_back
              FROM unnest($2::bigint[], $3::bigint[], $4::timestamptz[], $5::boolean[], $6::boolean[])
                     AS k (record_id, category_id, classified_at, counted, came_back)
             WHERE r.id = k.record_id AND r.user_id = $1
            """,
            classified.Select(mark => records.IdOf(mark.ExtractId)),
            classified.Select(mark =>
                mark.Category is null ? (long?)null : Tracked.Find(ids, WebText.Lower(mark.Category), "a category")
            ),
            classified.Select(mark => mark.ClassifiedAt),
            classified.Select(mark => mark.Counted),
            classified.Select(mark => mark.CameBack)
        );
    }

    private static async Task RestoreLabelsAsync(
        ImportScope scope,
        IReadOnlyList<Classification> classified,
        ImportedRecords records
    )
    {
        var links = classified
            .SelectMany(mark => mark.Labels.Select(label => (RecordId: records.IdOf(mark.ExtractId), Label: label)))
            .ToList();
        var ids = await NameStore.Labels.EnsureAsync(scope.Session, scope.UserId, links.Select(link => link.Label));
        await scope.ExecuteAsync(
            """
            INSERT INTO record_tags (user_id, record_id, tag_id)
            SELECT $1, * FROM unnest($2::bigint[], $3::bigint[])
            ON CONFLICT DO NOTHING
            """,
            links.Select(link => link.RecordId),
            links.Select(link => Tracked.Find(ids, WebText.Lower(link.Label), "a tag"))
        );
    }
}
