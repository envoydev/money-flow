using MoneyFlow.Server.App;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>The database of one test class, with every migration applied. Use it as a class fixture.</summary>
/// <param name="databases">Makes it.</param>
public class TestDatabase(TestDatabases databases) : IAsyncLifetime
{
    private Database? _database;
    private DatabaseConfig? _config;

    internal Database Database => _database ?? throw new InvalidOperationException("the test database is not ready");

    internal DatabaseConfig Config => _config ?? throw new InvalidOperationException("the test database is not ready");

    /// <summary>Tells whether the database starts with the whole schema.</summary>
    protected virtual bool Migrated => true;

    /// <inheritdoc />
    public async ValueTask InitializeAsync()
    {
        _config = await databases.CreateAsync(Migrated);
        _database = TestDatabases.Open(_config);
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        await Database.DisposeAsync();
        GC.SuppressFinalize(this);
    }

    /// <summary>Removes every user and all their rows, and starts the ids from 1 again.</summary>
    /// <returns>A task that ends when the rows are gone.</returns>
    internal Task ClearUsersAsync() => Database.ExecuteAsync("TRUNCATE users RESTART IDENTITY CASCADE");

    /// <summary>Waits until a statement in this database waits for a lock.</summary>
    /// <returns>A task that ends when one does.</returns>
    internal async Task WaitForLockAsync()
    {
        const string Waiting =
            "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'";
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while ((await Database.QueryAsync(Waiting, _ => 1)).Count == 0)
        {
            await Task.Delay(TimeSpan.FromMilliseconds(20), limit.Token);
        }
    }
}

/// <summary>The database of one test class with no table at all, for the tests of the schema itself.</summary>
/// <param name="databases">Makes it.</param>
public sealed class EmptyTestDatabase(TestDatabases databases) : TestDatabase(databases)
{
    /// <inheritdoc />
    protected override bool Migrated => false;

    /// <summary>Removes every table.</summary>
    /// <returns>A task that ends when they are gone.</returns>
    internal async Task ResetAsync()
    {
        await Database.ExecuteAsync("DROP SCHEMA public CASCADE");
        await Database.ExecuteAsync("CREATE SCHEMA public");
    }

    /// <summary>Lists the tables of the schema, `schema_migrations` left out.</summary>
    /// <returns>Their names in order.</returns>
    internal Task<IReadOnlyList<string>> TableNamesAsync() =>
        Database.QueryAsync(
            """
            SELECT table_name FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name <> 'schema_migrations'
             ORDER BY table_name
            """,
            row => row.Text("table_name")
        );

    /// <summary>Lists the applied migrations.</summary>
    /// <returns>Their numbers in order.</returns>
    internal Task<IReadOnlyList<long>> AppliedVersionsAsync() =>
        Database.QueryAsync("SELECT version FROM schema_migrations ORDER BY version", row => row.Number("version"));

    /// <summary>Makes a migrator on this database.</summary>
    /// <returns>The migrator, with the migrations of the program.</returns>
    internal Migrator Migrator() =>
        new(Microsoft.Extensions.Logging.Abstractions.NullLogger<Migrator>.Instance, TimeProvider.System, Database);
}
