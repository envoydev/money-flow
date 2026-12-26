using System.Text.Json.Nodes;
using MoneyFlow.Server.Bills;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Storages;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

/// <summary>Imports invented sheets for the user `alice`; there is a user `bob` too.</summary>
public abstract class ImportTest(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private protected const string First = "aaaaaaaaaaaaaaa1";
    private protected const string Second = "aaaaaaaaaaaaaaa2";
    private protected const string Third = "aaaaaaaaaaaaaaa3";

    private protected Database Database { get; } = test.Database;

    private protected TestUser Alice { get; private set; } = null!;

    private protected TestUser Bob { get; private set; } = null!;

    public virtual async ValueTask InitializeAsync()
    {
        await test.ClearUsersAsync();
        await Database.ExecuteAsync("TRUNCATE source_files RESTART IDENTITY CASCADE");
        Alice = await TestUsers.AddAsync(Database, "alice");
        Bob = await TestUsers.AddAsync(Database, "bob");
    }

    public virtual ValueTask DisposeAsync()
    {
        GC.SuppressFinalize(this);

        return ValueTask.CompletedTask;
    }

    private protected async Task<ImportResult> ImportAsync(
        ExtractionFixture fixture,
        string username = "alice",
        ImportOptions? options = null
    )
    {
        var folder = await fixture.WriteAsync();
        try
        {
            var extraction = await ExtractionReader.ReadAsync(folder);

            return await new SheetImporter(Database).ImportAsync(username, extraction, options ?? new ImportOptions());
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    private protected async Task<ImportCounts> LoadAsync(ExtractionFixture? fixture = null)
    {
        var result = await ImportAsync(fixture ?? new ExtractionFixture());
        Assert.Equal(ImportOutcome.Loaded, result.Outcome);

        return result.Counts!;
    }

    /// <summary>An extraction whose first record has other fields.</summary>
    private protected static ExtractionFixture WithFirst(string changes)
    {
        var fixture = new ExtractionFixture();
        fixture.Records[0] = ExtractionFixture.ARecord(changes);

        return fixture;
    }

    /// <summary>The cell of a record or an unread cell.</summary>
    private protected static JsonObject At(string range, string file = ExtractionFixture.FileB) =>
        new()
        {
            ["file"] = file,
            ["sheet"] = "ZZ-sheet",
            ["range"] = range,
        };

    private protected async Task<ImportedRow> RecordOfAsync(string extractId) =>
        Assert.Single(
            await Database.QueryAsync(
                """
                SELECT r.id, c.name AS category, r.user_classified_at IS NOT NULL AS classified, r.counted, r.came_back,
                       ARRAY(SELECT t.name FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
                              WHERE rt.record_id = r.id ORDER BY t.name) AS labels,
                       r.direction, r.paid_on, s.name AS account, r.storage_basis, v.name AS saving
                  FROM records AS r
                  JOIN source_cells AS sc ON sc.id = r.source_cell_id
                  LEFT JOIN categories AS c ON c.id = r.category_id
                  LEFT JOIN categories AS v ON v.id = r.saving_id
                  LEFT JOIN storages AS s ON s.id = r.storage_id
                 WHERE sc.extract_id = $1
                """,
                row => new ImportedRow(row.Number("id"), row.TextOrNull("category"))
                {
                    Labels = string.Join(',', row.Texts("labels")),
                    Classified = row.Flag("classified"),
                    Counted = row.Flag("counted"),
                    CameBack = row.Flag("came_back"),
                    Payment = (row.Text("direction"), row.DayOrNull("paid_on"), row.TextOrNull("account")),
                    Basis = row.TextOrNull("storage_basis"),
                    Saving = row.TextOrNull("saving"),
                },
                extractId
            )
        );

    /// <summary>Marks a record of a sheet, as the record page does.</summary>
    private protected async Task ClassifyAsync(long id, string category, params string[] labels)
    {
        await Database.ExecuteAsync(
            """
            WITH mine AS (
              INSERT INTO categories (user_id, name) VALUES ($1, $3)
              ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id)
            UPDATE records SET category_id = (SELECT id FROM mine), user_classified_at = now() WHERE id = $2
            """,
            Alice.Id,
            id,
            category
        );
        await Database.ExecuteAsync("DELETE FROM record_tags WHERE record_id = $1", id);
        foreach (var label in labels)
        {
            await Database.ExecuteAsync(
                """
                WITH mine AS (
                  INSERT INTO tags (user_id, name) VALUES ($1, $3)
                  ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id)
                INSERT INTO record_tags (user_id, record_id, tag_id) SELECT $1, $2, id FROM mine
                """,
                Alice.Id,
                id,
                label
            );
        }
    }

    private protected Task PayAsync(long id, Payment payment) =>
        new BillStore(Database).PayAsync(Alice.Id, id, payment);

    private protected Task<IReadOnlyList<Storage>> StoragesAsync() => new StorageStore(Database).ListAsync(Alice.Id);

    private protected Task<long> AddStorageAsync(string name, string kind = "bank_account") =>
        InsertAsync(
            "INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, $3) RETURNING id",
            Alice.Id,
            name,
            kind
        );

    /// <summary>Adds a spend as the app does; one with a bank id is a payment that the bank had.</summary>
    private protected Task<long> AddAppSpendAsync(string? bankRef = null) =>
        InsertAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                                 label, bank_ref)
            VALUES ($1, '2026-03-20', '2026-03-20', '2026-03-20', 4200, 'UAH', 'spend', 'ZZ-app', $2)
            RETURNING id
            """,
            Alice.Id,
            bankRef
        );

    /// <summary>Adds the record of 7.00 for the unread cell H9, as the app does.</summary>
    private protected Task<long> AddForCellAsync() =>
        InsertAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                                 unsettled_cell_id)
            SELECT user_id, '2026-03-20', '2026-03-16', '2026-04-15', 700, 'UAH', 'spend', id
              FROM unsettled_cells WHERE cell_range = 'H9' RETURNING id
            """
        );

    /// <summary>An extraction that now reads the row of the cell H9 as a record of 7.00.</summary>
    private protected static ExtractionFixture WithReadCell()
    {
        var fixture = new ExtractionFixture();
        fixture.Unknowns.RemoveAt(2);
        var record = ExtractionFixture.ARecord("""{"id":"ccccccccccccccc1","amount":"7"}""");
        record["source"] = At("G9:I9");
        fixture.Records.Add(record);

        return fixture;
    }

    private protected async Task<long> InsertAsync(string sql, params object?[] values) =>
        Assert.Single(await Database.QueryAsync(sql, row => row.Number("id"), values));

    private protected async Task<long> CountAsync(string table) =>
        Assert.Single(await Database.QueryAsync($"SELECT count(*) AS n FROM {table}", row => row.Number("n")));

    private protected Task<IReadOnlyList<string>> NamesAsync(string sql) =>
        Database.QueryAsync(sql, row => row.Text("name"));
}

/// <summary>A record of a sheet, as the database has it after an import.</summary>
internal sealed record ImportedRow(long Id, string? Category)
{
    public string Labels { get; init; } = "";

    public bool Classified { get; init; }

    public bool Counted { get; init; }

    public bool CameBack { get; init; }

    public (string Direction, string? PaidOn, string? Account) Payment { get; init; }

    public string? Basis { get; init; }

    public string? Saving { get; init; }
}
