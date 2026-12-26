using MoneyFlow.Server.Tests.TestSupport;
using Npgsql;

namespace MoneyFlow.Server.Tests.Db;

public sealed class MigratorTests(EmptyTestDatabase test) : IClassFixture<EmptyTestDatabase>, IAsyncLifetime
{
    private static readonly string[] LedgerTables =
    [
        "balances",
        "categories",
        "currencies",
        "record_flags",
        "record_tags",
        "records",
        "source_cells",
        "source_files",
        "tags",
        "users",
    ];

    private static readonly long[] AllVersions = [.. Enumerable.Range(1, 23).Select(version => (long)version)];

    public async ValueTask InitializeAsync() => await test.ResetAsync();

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task Create_The_Ledger_Tables_When_The_First_Version_Is_Applied()
    {
        await test.Migrator().UpAsync(1);

        Assert.Equal(LedgerTables, await test.TableNamesAsync());
        Assert.Equal([1], await test.AppliedVersionsAsync());
    }

    [Fact]
    public async Task Change_Nothing_When_It_Runs_Again()
    {
        await test.Migrator().UpAsync();
        const string Marks = "SELECT version || ' ' || applied_at AS mark FROM schema_migrations ORDER BY version";
        var before = await test.Database.QueryAsync(Marks, row => row.Text("mark"));

        var applied = await test.Migrator().UpAsync();

        Assert.Equal(0, applied);
        Assert.Equal(before, await test.Database.QueryAsync(Marks, row => row.Text("mark")));
    }

    [Fact]
    public async Task Go_Down_And_Up_When_Asked()
    {
        await test.Migrator().UpAsync(1);

        await test.Migrator().DownAsync(0);
        var without = await test.TableNamesAsync();
        var versions = await test.AppliedVersionsAsync();
        await test.Migrator().UpAsync(1);

        Assert.Empty(without);
        Assert.Empty(versions);
        Assert.Equal(LedgerTables, await test.TableNamesAsync());
    }

    [Fact]
    public async Task Apply_Every_File_When_No_Version_Is_Named()
    {
        var applied = await test.Migrator().UpAsync();

        Assert.Equal(AllVersions.Length, applied);
        Assert.Equal(AllVersions, await test.AppliedVersionsAsync());
    }

    [Fact]
    public async Task Wait_For_Each_Other_When_Two_Start_Together()
    {
        var applied = await Task.WhenAll(test.Migrator().UpAsync(), test.Migrator().UpAsync());

        Assert.Equal([0, AllVersions.Length], applied.Order());
        Assert.Equal(AllVersions, await test.AppliedVersionsAsync());
    }

    [Fact]
    public async Task Refuse_A_Record_When_Its_Category_Is_Of_Another_User()
    {
        var (alice, bob) = await AddLedgerUsersAsync();
        var categories = await test.Database.QueryAsync(
            "INSERT INTO categories (user_id, name) VALUES ($1, 'ZZ-cat') RETURNING id",
            row => row.Number("id"),
            bob
        );

        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            test.Database.ExecuteAsync(
                """
                INSERT INTO records (user_id, period_start, period_end, amount_minor, currency, direction, category_id)
                VALUES ($1, '2026-01-01', '2026-01-31', 100, 'UAH', 'spend', $2)
                """,
                alice,
                categories[0]
            )
        );

        Assert.Equal("23503", error.SqlState);
    }

    [Fact]
    public async Task Refuse_A_Record_When_Its_Period_Starts_After_It_Ends()
    {
        var (alice, _) = await AddLedgerUsersAsync();

        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            test.Database.ExecuteAsync(
                """
                INSERT INTO records (user_id, period_start, period_end, amount_minor, currency, direction)
                VALUES ($1, '2026-02-01', '2026-01-31', 100, 'UAH', 'spend')
                """,
                alice
            )
        );

        Assert.Equal("23514", error.SqlState);
    }

    [Fact]
    public async Task Refuse_A_Cell_Range_When_It_Starts_With_A_Digit()
    {
        await test.Migrator().UpAsync(1);
        var files = await test.Database.QueryAsync(
            "INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-file', 'ZZ', 'L01') RETURNING id",
            row => row.Number("id")
        );
        const string AddCell =
            "INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind) VALUES ($1, 'ZZ-sheet', $2, $3, 'record')";
        await test.Database.ExecuteAsync(AddCell, files[0], "A$1", "ZZ-1");

        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            test.Database.ExecuteAsync(AddCell, files[0], "1A", "ZZ-2")
        );

        Assert.Equal("23514", error.SqlState);
    }

    private async Task<(long Alice, long Bob)> AddLedgerUsersAsync()
    {
        await test.Migrator().UpAsync(1);
        var ids = await test.Database.QueryAsync(
            "INSERT INTO users (name) VALUES ('ZZ-a'), ('ZZ-b') RETURNING id",
            row => row.Number("id")
        );
        await test.Database.ExecuteAsync("INSERT INTO currencies (code, exponent) VALUES ('UAH', 2)");

        return (ids[0], ids[1]);
    }
}
