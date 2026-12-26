using MoneyFlow.Server.Db;
using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Names;

/// <summary>A category as the forms offer it.</summary>
/// <param name="Name">Its stored name.</param>
/// <param name="Kind">What it is.</param>
/// <param name="Icon">The key of its icon, or null while the user picked none.</param>
/// <param name="NameUk">Its Ukrainian text, or null.</param>
internal sealed record Category(string Name, CategoryKind Kind, string? Icon, string? NameUk);

/// <summary>A label as the forms offer it.</summary>
internal sealed record Label(string Name, string? NameUk);

/// <summary>Every name of a user.</summary>
internal sealed record NameList(IReadOnlyList<Category> Categories, IReadOnlyList<Label> Labels);

/// <summary>Lists the categories and labels of a user.</summary>
/// <param name="database">The database.</param>
internal sealed class NameLists(Database database)
{
    /// <summary>Lists the names.</summary>
    /// <param name="userId">The user.</param>
    /// <returns>The names; every sheet category is there, also one that is not stored yet.</returns>
    public async Task<NameList> ListAsync(long userId) => new(await CategoriesAsync(userId), await LabelsAsync(userId));

    private async Task<IReadOnlyList<Category>> CategoriesAsync(long userId)
    {
        var stored = await database.QueryAsync(
            "SELECT name, kind, icon, name_uk FROM categories WHERE user_id = $1",
            row => new Category(
                row.Text("name"),
                CategoryKinds.Parse(row.Text("kind")),
                row.TextOrNull("icon"),
                row.TextOrNull("name_uk")
            ),
            userId
        );
        var byName = new Dictionary<string, Category>(StringComparer.Ordinal);
        foreach (var category in stored)
        {
            byName[WebText.Lower(category.Name)] = category;
        }

        foreach (var name in CategoryKinds.Sheet)
        {
            var known = byName.GetValueOrDefault(name);
            byName[name] = new Category(name, CategoryKind.Sheet, known?.Icon, known?.NameUk);
        }

        return [.. byName.Values.OrderBy(category => new NamedKind(category.Name, category.Kind), CategoryKinds.Order)];
    }

    /// <summary>
    /// A category name that is only ever carried inside its own category is the mark of the import, not a label.
    /// </summary>
    private Task<IReadOnlyList<Label>> LabelsAsync(long userId) =>
        database.QueryAsync(
            """
            SELECT t.name, t.name_uk FROM tags AS t
             WHERE t.user_id = $1
               AND NOT lower(t.name) = ANY($2::text[])
               AND NOT (
                 t.name = ANY($3::text[])
                 AND EXISTS (SELECT 1 FROM record_tags AS rt WHERE rt.user_id = $1 AND rt.tag_id = t.id)
                 AND NOT EXISTS (
                   SELECT 1 FROM record_tags AS rt
                     JOIN records AS r ON r.user_id = rt.user_id AND r.id = rt.record_id
                     LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
                    WHERE rt.user_id = $1 AND rt.tag_id = t.id
                      AND lower(coalesce(c.name, '')) <> lower(t.name)))
             ORDER BY t.name
            """,
            row => new Label(row.Text("name"), row.TextOrNull("name_uk")),
            userId,
            CategoryKinds.Flags,
            CategoryKinds.Sheet
        );
}
