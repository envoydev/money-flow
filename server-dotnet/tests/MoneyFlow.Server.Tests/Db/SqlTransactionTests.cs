using MoneyFlow.Server.Tests.TestSupport;
using Npgsql;

namespace MoneyFlow.Server.Tests.Db;

public sealed class SqlTransactionTests(EmptyTestDatabase test) : IClassFixture<EmptyTestDatabase>, IAsyncLifetime
{
    public async ValueTask InitializeAsync()
    {
        await test.ResetAsync();
        await test.Database.ExecuteAsync("CREATE TABLE notes (body TEXT NOT NULL)");
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task Keep_The_Rows_When_The_Unit_Ends_Well()
    {
        await test.Database.InTransactionAsync(session => session.ExecuteAsync("INSERT INTO notes VALUES ('one')"));

        Assert.Equal(1, await CountAsync());
    }

    [Fact]
    public async Task Keep_Nothing_And_Throw_Its_Error_When_The_Unit_Fails()
    {
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            test.Database.InTransactionAsync(async session =>
            {
                await session.ExecuteAsync("INSERT INTO notes VALUES ('one')");

                throw new InvalidOperationException("the first failure");
            })
        );

        Assert.Equal("the first failure", error.Message);
        Assert.Equal(0, await CountAsync());
    }

    [Fact]
    public async Task Throw_The_Error_That_Broke_The_Connection_When_The_Rollback_Fails_Too()
    {
        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            test.Database.InTransactionAsync(session =>
                session.ExecuteAsync("SELECT pg_terminate_backend(pg_backend_pid())")
            )
        );

        Assert.Equal("57P01", error.SqlState);
        Assert.Equal(0, await CountAsync());
    }

    private async Task<long> CountAsync() =>
        (await test.Database.QueryAsync("SELECT count(*) AS n FROM notes", row => row.Number("n")))[0];
}
