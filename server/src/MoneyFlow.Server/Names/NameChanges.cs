using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Names;

/// <summary>What to change of a category; a field that the request did not send keeps its value.</summary>
internal sealed record CategoryChange(bool SetsIcon, string? Icon, bool SetsUkrainian, string? Ukrainian);

/// <summary>A category after a change.</summary>
internal sealed record ChangedCategory(long Id, string Name, string? Icon, string? NameUk);

/// <summary>Changes the icon and the Ukrainian text of names that are stored.</summary>
/// <param name="database">The database.</param>
internal sealed class NameChanges(Database database)
{
    /// <summary>Changes a category.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="name">The name in any case.</param>
    /// <param name="change">What changes.</param>
    /// <returns>The category, or null when the user has none with this name.</returns>
    public async Task<ChangedCategory?> ChangeCategoryAsync(long userId, string name, CategoryChange change)
    {
        // The list of names offers every sheet category, also one that is not stored yet.
        if (CategorySpelling.OfSheet(name) is not null)
        {
            await NameStore.Categories.AddAsync(database, userId, name);
        }

        var rows = await database.QueryAsync(
            """
            UPDATE categories
               SET icon = CASE WHEN $3 THEN $4 ELSE icon END,
                   name_uk = CASE WHEN $5 THEN $6 ELSE name_uk END,
                   updated_at = now(), version = version + 1
             WHERE user_id = $1 AND lower(name) = lower($2)
             RETURNING id, name, icon, name_uk
            """,
            row => new ChangedCategory(
                row.Number("id"),
                row.Text("name"),
                row.TextOrNull("icon"),
                row.TextOrNull("name_uk")
            ),
            userId,
            name,
            change.SetsIcon,
            change.Icon,
            change.SetsUkrainian,
            change.Ukrainian
        );

        return rows.SingleOrDefault();
    }

    /// <summary>Sets or clears the Ukrainian text of a label.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="name">The name in any case.</param>
    /// <param name="ukrainian">The text, or null for none.</param>
    /// <returns>The label, or null when the user has none with this name.</returns>
    public async Task<AddedName?> SetLabelTextAsync(long userId, string name, string? ukrainian)
    {
        var rows = await database.QueryAsync(
            """
            UPDATE tags SET name_uk = $3, updated_at = now(), version = version + 1
             WHERE user_id = $1 AND lower(name) = lower($2) RETURNING id, name
            """,
            row => new AddedName(row.Number("id"), row.Text("name"), Created: false),
            userId,
            name,
            ukrainian
        );

        return rows.SingleOrDefault();
    }
}
