using MoneyFlow.Server.Db;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Records;

/// <summary>Writes the category and the labels of a record.</summary>
internal static class RecordClassification
{
    /// <summary>The flag and own-category tags are the sheets' own; only the user's labels are replaced.</summary>
    private static readonly string RemoveLabelsSql = $"""
        DELETE FROM record_tags AS rt USING tags AS t
          WHERE rt.record_id = $1 AND rt.user_id = $2 AND t.user_id = rt.user_id AND t.id = rt.tag_id
            AND NOT {CategoryKinds.HiddenTagSql(
            "t.name",
            "(SELECT c.name FROM categories AS c WHERE c.user_id = $2 AND c.id = $3)"
        )}
        """;

    /// <summary>Gives a record its category and labels, and adds the names that are new.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="recordId">The record.</param>
    /// <param name="marks">The names.</param>
    /// <returns>A task.</returns>
    public static async Task WriteAsync(ISqlSession session, long userId, long recordId, Marks marks)
    {
        var categoryId = await CategoryIdAsync(session, userId, marks.Category);
        await session.ExecuteAsync(
            "UPDATE records SET category_id = $3 WHERE id = $1 AND user_id = $2",
            recordId,
            userId,
            categoryId
        );
        await session.ExecuteAsync(RemoveLabelsSql, recordId, userId, categoryId);
        if (marks.Labels.Count > 0)
        {
            await AddLabelsAsync(session, userId, recordId, marks.Labels);
        }
    }

    private static async Task AddLabelsAsync(
        ISqlSession session,
        long userId,
        long recordId,
        IReadOnlyList<string> labels
    )
    {
        var tags = await NameStore.Labels.EnsureAsync(session, userId, labels);
        await session.ExecuteAsync(
            """
            INSERT INTO record_tags (user_id, record_id, tag_id)
                 SELECT $1, $2, unnest($3::bigint[])
                 ON CONFLICT DO NOTHING
            """,
            userId,
            recordId,
            tags.Values.ToArray()
        );
    }

    private static async Task<long?> CategoryIdAsync(ISqlSession session, long userId, string? category)
    {
        if (category is null)
        {
            return null;
        }

        var ids = await NameStore.Categories.EnsureAsync(session, userId, [category]);

        return ids.TryGetValue(WebText.Lower(category), out var id) ? id : null;
    }
}
