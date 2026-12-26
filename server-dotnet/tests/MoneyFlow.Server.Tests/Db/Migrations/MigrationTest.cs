using MoneyFlow.Server.Tests.TestSupport;
using Npgsql;

namespace MoneyFlow.Server.Tests.Db.Migrations;

/// <summary>A test of one migration, on a database that has every earlier one.</summary>
/// <param name="test">The database.</param>
/// <param name="version">The migration.</param>
public abstract class MigrationTest(EmptyTestDatabase test, int version)
    : IClassFixture<EmptyTestDatabase>,
        IAsyncLifetime
{
    protected const string CheckViolation = "23514";
    protected const string UniqueViolation = "23505";
    protected const string UnknownReference = "23503";
    protected const string StillUsed = "23001";

    public virtual async ValueTask InitializeAsync()
    {
        await test.ResetAsync();
        await test.Migrator().UpAsync(version - 1);
    }

    public ValueTask DisposeAsync()
    {
        GC.SuppressFinalize(this);

        return ValueTask.CompletedTask;
    }

    /// <summary>Applies the migration.</summary>
    protected Task UpAsync() => test.Migrator().UpAsync(version);

    /// <summary>Reverts the migration.</summary>
    protected Task DownAsync() => test.Migrator().DownAsync(version - 1);

    protected Task<int> RunAsync(string sql, params object?[] values) => test.Database.ExecuteAsync(sql, values);

    /// <summary>Runs an INSERT and gives the id of the new row.</summary>
    protected async Task<long> IdAsync(string insert, params object?[] values) =>
        Assert.Single(await test.Database.QueryAsync($"{insert} RETURNING id", row => row.Number("id"), values));

    /// <summary>Gives the rows of a query as JSON text.</summary>
    protected async Task<string> RowsAsync(string query, params object?[] values) =>
        Assert.Single(
            await test.Database.QueryAsync(
                $"SELECT coalesce(json_agg(q), '[]')::text AS rows FROM ({query}) AS q",
                row => row.Text("rows").Replace(" \n ", string.Empty, StringComparison.Ordinal),
                values
            )
        );

    /// <summary>Gives the only value of a query, which is a text; an empty one for NULL.</summary>
    protected async Task<string> TextAsync(string query, params object?[] values) =>
        Assert.Single(
            await test.Database.QueryAsync($"SELECT coalesce(({query}), '') AS value", row => row.Text("value"), values)
        );

    protected Task<string> CountAsync(string table) => TextAsync($"SELECT count(*)::text FROM {table}");

    protected async Task<IReadOnlyList<string>> ColumnsAsync(string table) =>
        await test.Database.QueryAsync(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
            row => row.Text("column_name"),
            table
        );

    protected Task<IReadOnlyList<string>> TablesAsync() => test.TableNamesAsync();

    protected Task<long> AddUserAsync(string name = "zz-user") =>
        IdAsync("INSERT INTO users (name, username, password_hash) VALUES ($1, $1, 'ZZ-hash')", name);

    protected Task<long> AddStorageAsync(long userId, string name = "ZZ-bank") =>
        IdAsync("INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'bank_account')", userId, name);

    /// <summary>Adds a record of 100 in UAH on 2026-11-20, in the period from 2026-11-16 to 2026-12-15.</summary>
    protected Task<long> AddRecordAsync(long userId, string direction = "spend") =>
        IdAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
            VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', $2)
            """,
            userId,
            direction
        );

    /// <summary>Checks that PostgreSQL refuses the work, and why.</summary>
    protected static async Task RefusesAsync(string code, Func<Task> work, string? constraint = null)
    {
        var error = await Assert.ThrowsAsync<PostgresException>(work);
        Assert.Equal(code, error.SqlState);
        if (constraint is not null)
        {
            Assert.Equal(constraint, error.ConstraintName);
        }
    }
}
