using MoneyFlow.Server.Db;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Names;

/// <summary>A category or a label that a request asked for.</summary>
/// <param name="Id">Its id.</param>
/// <param name="Name">Its stored spelling.</param>
/// <param name="Created">False when the user had it already.</param>
internal sealed record AddedName(long Id, string Name, bool Created);

/// <summary>
/// The names of one user's categories or labels. A name is one per user whatever its case, so every look-up goes through
/// the lower case.
/// </summary>
internal sealed class NameStore
{
    public static readonly NameStore Categories = new("categories", CategorySpelling.Stored);

    public static readonly NameStore Labels = new("tags", name => name);

    private readonly string _table;
    private readonly Func<string, string> _spell;

    private NameStore(string table, Func<string, string> spell)
    {
        _table = table;
        _spell = spell;
    }

    /// <summary>Finds names and adds the missing ones; the first spelling given is the one stored.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="names">The names, in any case, with doubles.</param>
    /// <returns>The ids by lower-case name.</returns>
    public async Task<IReadOnlyDictionary<string, long>> EnsureAsync(
        ISqlSession session,
        long userId,
        IEnumerable<string> names
    )
    {
        var spellings = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var name in names.Select(_spell))
        {
            spellings.TryAdd(WebText.Lower(name), name);
        }

        if (spellings.Count == 0)
        {
            return new Dictionary<string, long>(StringComparer.Ordinal);
        }

        await session.ExecuteAsync(
            $"""
            INSERT INTO {_table} (user_id, name) SELECT $1, unnest($2::text[])
            ON CONFLICT (user_id, lower(name)) DO NOTHING
            """,
            userId,
            spellings.Values.ToArray()
        );
        var rows = await session.QueryAsync(
            $"SELECT id, name FROM {_table} WHERE user_id = $1 AND lower(name) = ANY($2::text[])",
            row => (Id: row.Number("id"), Name: row.Text("name")),
            userId,
            spellings.Keys.ToArray()
        );

        return rows.ToDictionary(row => WebText.Lower(row.Name), row => row.Id, StringComparer.Ordinal);
    }

    /// <summary>Finds the id of a name.</summary>
    /// <param name="session">The database.</param>
    /// <param name="userId">The user.</param>
    /// <param name="name">The name in any case.</param>
    /// <returns>The id, or null when the user has no such name.</returns>
    public async Task<long?> FindAsync(ISqlSession session, long userId, string name) =>
        (await FindRowAsync(session, userId, name))?.Id;

    /// <summary>Adds one name; the unique index settles a race, and the loser reads the row of the winner.</summary>
    /// <param name="session">The database.</param>
    /// <param name="userId">The user.</param>
    /// <param name="name">The name.</param>
    /// <param name="ukrainian">Its Ukrainian text, or null.</param>
    /// <returns>The row, new or old.</returns>
    public async Task<AddedName> AddAsync(ISqlSession session, long userId, string name, string? ukrainian = null)
    {
        var spelled = _spell(name);
        var created = await session.QueryAsync(
            $"""
            INSERT INTO {_table} (user_id, name, name_uk) VALUES ($1, $2, $3)
            ON CONFLICT (user_id, lower(name)) DO NOTHING RETURNING id, name
            """,
            row => new AddedName(row.Number("id"), row.Text("name"), Created: true),
            userId,
            spelled,
            ukrainian
        );

        return created.Count == 1
            ? created[0]
            : await FindRowAsync(session, userId, spelled)
                ?? throw new InvalidOperationException($"a name that clashed in {_table} is gone");
    }

    private async Task<AddedName?> FindRowAsync(ISqlSession session, long userId, string name)
    {
        var rows = await session.QueryAsync(
            $"SELECT id, name FROM {_table} WHERE user_id = $1 AND lower(name) = lower($2)",
            row => new AddedName(row.Number("id"), row.Text("name"), Created: false),
            userId,
            name
        );

        return rows.SingleOrDefault();
    }
}
