using Npgsql;

namespace MoneyFlow.Server.Db;

/// <summary>One transaction on one connection.</summary>
internal static class SqlTransaction
{
    /// <summary>Runs work between `BEGIN` and `COMMIT`.</summary>
    /// <typeparam name="T">What the work answers.</typeparam>
    /// <param name="session">The connection.</param>
    /// <param name="work">The work, on the same connection.</param>
    /// <param name="keeps">Tells from the answer whether the work is kept; with none it always is.</param>
    /// <returns>The answer of the work, after the commit or the rollback.</returns>
    public static async Task<T> RunAsync<T>(ISqlSession session, Func<Task<T>> work, Func<T, bool>? keeps = null)
    {
        await session.ExecuteAsync("BEGIN");
        try
        {
            var result = await work();
            await session.ExecuteAsync(keeps?.Invoke(result) ?? true ? "COMMIT" : "ROLLBACK");

            return result;
        }
        catch
        {
            await RollbackAsync(session);

            throw;
        }
    }

    /// <summary>The error that led here is the one to report, also when the connection is gone.</summary>
    private static async Task RollbackAsync(ISqlSession session)
    {
        try
        {
            await session.ExecuteAsync("ROLLBACK");
        }
        catch (Exception error) when (error is NpgsqlException or InvalidOperationException)
        {
            // A broken connection ends its transaction by itself, and the pool drops it.
        }
    }
}
