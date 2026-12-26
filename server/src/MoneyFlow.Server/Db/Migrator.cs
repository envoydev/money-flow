using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Db;

/// <summary>Brings the schema to a version, one server at a time.</summary>
/// <param name="log">Hears of each step.</param>
/// <param name="time">The clock.</param>
/// <param name="database">The database.</param>
/// <param name="folder">The folder of the SQL files; the one beside the program when it is not given.</param>
internal sealed class Migrator(ILogger<Migrator> log, TimeProvider time, Database database, string? folder = null)
{
    private const long LockKey = 727_274_401;
    private const string LockSql = "SELECT pg_advisory_lock($1)";
    private const string UnlockSql = "SELECT pg_advisory_unlock($1)";
    private static readonly TimeSpan LongWait = TimeSpan.FromSeconds(5);

    private readonly string _folder = folder ?? Path.Combine(AppContext.BaseDirectory, "migrations");

    /// <summary>Applies every migration that `schema_migrations` does not name.</summary>
    /// <param name="upTo">The last version to apply; every one when it is not given.</param>
    /// <returns>The number of migrations it applied.</returns>
    public Task<int> UpAsync(int upTo = int.MaxValue)
    {
        var migrations = MigrationFile.List(_folder);

        return LockedAsync(async session =>
        {
            var applied = await AppliedAsync(session);
            var open = migrations.Where(one => one.Version <= upTo && !applied.Contains(one.Version)).ToList();
            foreach (var migration in open)
            {
                await RunFileAsync(
                    session,
                    migration.UpFile,
                    "INSERT INTO schema_migrations (version) VALUES ($1)",
                    migration.Version
                );
                log.Info("migration applied", ("version", migration.Version));
            }

            return open.Count;
        });
    }

    /// <summary>Reverts every applied migration above a version, the newest first.</summary>
    /// <param name="to">The version to go back to.</param>
    /// <returns>The number of migrations it reverted.</returns>
    public Task<int> DownAsync(int to)
    {
        var migrations = MigrationFile.List(_folder);

        return LockedAsync(async session =>
        {
            var applied = await AppliedAsync(session);
            var open = migrations.Reverse().Where(one => one.Version > to && applied.Contains(one.Version)).ToList();
            foreach (var migration in open)
            {
                await RunFileAsync(
                    session,
                    migration.DownFile,
                    "DELETE FROM schema_migrations WHERE version = $1",
                    migration.Version
                );
                log.Info("migration reverted", ("version", migration.Version));
            }

            return open.Count;
        });
    }

    private static async Task RunFileAsync(ISqlSession session, string file, string recordSql, int version)
    {
        var script = await File.ReadAllTextAsync(file);
        await SqlTransaction.RunAsync(session, async () =>
        {
            await session.ExecuteAsync(script);

            return await session.ExecuteAsync(recordSql, version);
        });
    }

    private static async Task<HashSet<long>> AppliedAsync(ISqlSession session)
    {
        await session.ExecuteAsync(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
              version INT PRIMARY KEY,
              applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        );

        return [.. await session.QueryAsync("SELECT version FROM schema_migrations", row => row.Number("version"))];
    }

    /// <summary>The lock belongs to the connection, so the whole work stays on one.</summary>
    private Task<int> LockedAsync(Func<ISqlSession, Task<int>> work) =>
        database.OnOneConnectionAsync(async session =>
        {
            var started = time.GetTimestamp();
            await session.ExecuteAsync(LockSql, LockKey);
            var waited = time.GetElapsedTime(started);
            if (waited > LongWait)
            {
                log.Warn("waited for the migration lock", ("waitedMs", (long)waited.TotalMilliseconds));
            }

            try
            {
                return await work(session);
            }
            finally
            {
                await session.ExecuteAsync(UnlockSql, LockKey);
            }
        });
}
