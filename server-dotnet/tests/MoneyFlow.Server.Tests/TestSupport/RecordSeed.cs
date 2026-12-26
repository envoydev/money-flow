using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>An invented record, written past the API.</summary>
/// <param name="Day">Its day, or null for a planned one.</param>
/// <param name="Amount">The amount in minor units.</param>
/// <param name="Direction">Its direction.</param>
/// <param name="Category">The name of its category, added when it is missing.</param>
internal sealed record RecordSeed(string? Day, long Amount, string Direction = "spend", string? Category = null)
{
    public string Start { get; init; } = "2026-11-16";

    public string End { get; init; } = "2026-12-15";

    public string Currency { get; init; } = "UAH";

    public IReadOnlyList<string> Labels { get; init; } = [];

    public bool Counted { get; init; } = true;

    /// <summary>The name of the saving that paid it, which must be there already.</summary>
    public string? PaidFrom { get; init; }

    /// <summary>Gives the record a cell of a sheet.</summary>
    public bool Imported { get; init; }

    /// <summary>Writes the record.</summary>
    /// <param name="database">The database.</param>
    /// <param name="userId">The owner.</param>
    /// <returns>Its id.</returns>
    public async Task<long> AddAsync(Database database, long userId)
    {
        const string Insert = """
            INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor,
                                 currency, direction, category_id, counted, saving_id)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                    (SELECT id FROM categories WHERE user_id = $1 AND name = $11)) RETURNING id
            """;
        long? cell = Imported ? await AddCellAsync(database) : null;
        long? category = Category is null ? null : await NameAsync(database, "categories", userId, Category);
        object?[] values = [userId, cell, Day, Start, End, Amount, Currency, Direction, category, Counted, PaidFrom];
        var id = await IdAsync(database, Insert, values);
        foreach (var label in Labels)
        {
            await database.ExecuteAsync(
                "INSERT INTO record_tags (user_id, record_id, tag_id) VALUES ($1, $2, $3)",
                userId,
                id,
                await NameAsync(database, "tags", userId, label)
            );
        }

        return id;
    }

    private static Task<long> NameAsync(Database database, string table, long userId, string name) =>
        IdAsync(
            database,
            $"""
            INSERT INTO {table} (user_id, name) VALUES ($1, $2)
            ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id
            """,
            userId,
            name
        );

    private static Task<long> AddCellAsync(Database database) =>
        IdAsync(
            database,
            """
            WITH file AS (
              INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-2026/ZZ-sheet.xlsx', 'ZZ-hash', 'L05')
              ON CONFLICT (path) DO UPDATE SET path = EXCLUDED.path RETURNING id)
            INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
            SELECT id, 'ZZ-sheet', 'B' || n, 'ZZ-extract-' || n, 'record'
              FROM file, (SELECT count(*) + 1 AS n FROM source_cells) AS place RETURNING id
            """
        );

    private static async Task<long> IdAsync(Database database, string sql, params object?[] values) =>
        Assert.Single(await database.QueryAsync(sql, row => row.Number("id"), values));
}
