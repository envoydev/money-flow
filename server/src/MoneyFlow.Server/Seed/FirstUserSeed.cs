using MoneyFlow.Server.App;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Seed;

/// <summary>
/// Makes the first user and imports the sheets, only while there is no user: a later run would replace imported records
/// that were edited in the app.
/// </summary>
/// <param name="log">The log.</param>
/// <param name="database">The database.</param>
internal sealed class FirstUserSeed(ILogger<FirstUserSeed> log, Database database)
{
    private const long LockKey = 727_274_402;

    /// <summary>Seeds the database, or does nothing when it has a user.</summary>
    /// <param name="seed">The user and the folder of the extraction.</param>
    /// <returns>A task that ends when the user is there.</returns>
    /// <exception cref="ExtractionError">The extraction is refused.</exception>
    /// <exception cref="SeedCheckError">The loaded rows differ from the extraction; nothing is kept.</exception>
    public async Task RunAsync(SeedConfig seed)
    {
        if (await HasUsersAsync(database))
        {
            log.Info("seed skipped - users exist");

            return;
        }

        var extraction = await ExtractionReader.ReadAsync(seed.Folder);
        var hash = PasswordHash.Hash(seed.Password, ScryptCost.Owasp);
        var loaded = await database.InTransactionAsync(session =>
            LoadAsync(session, new FirstUser(seed.Username, hash), extraction)
        );
        if (loaded is null)
        {
            log.Info("seed skipped - users exist");

            return;
        }

        log.Info(
            "seed loaded",
            ("userId", loaded.UserId),
            ("records", loaded.Counts.Records),
            ("balances", loaded.Counts.Balances),
            ("flags", loaded.Counts.Flags),
            ("missingLabels", loaded.MissingLabels)
        );
    }

    /// <summary>The lock makes a second server that starts now wait, and then find the user.</summary>
    private static async Task<Loaded?> LoadAsync(ISqlSession session, FirstUser user, Extraction extraction)
    {
        await session.ExecuteAsync("SELECT pg_advisory_xact_lock($1)", LockKey);
        if (await HasUsersAsync(session))
        {
            return null;
        }

        var ids = await session.QueryAsync(
            "INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2) RETURNING id",
            row => row.Number("id"),
            user.Name,
            user.PasswordHash
        );
        var scope = new ImportScope(session, ids[0]);
        var counts = await ExtractionLoad.RunAsync(scope, extraction);
        var report = await ImportCheck.RunAsync(scope, extraction);

        return report.Passed
            ? new Loaded(scope.UserId, counts, report.MissingLabels.Count)
            : throw new SeedCheckError(report);
    }

    private static async Task<bool> HasUsersAsync(ISqlSession session) =>
        (await session.QueryAsync("SELECT 1 FROM users LIMIT 1", _ => true)).Count > 0;

    private sealed record FirstUser(string Name, string PasswordHash);

    private sealed record Loaded(long UserId, ImportCounts Counts, int MissingLabels);
}

/// <summary>The rows of the first import differ from the extraction.</summary>
/// <param name="report">What differs; only its counts reach the message.</param>
internal sealed class SeedCheckError(CheckReport report)
    : Exception($"seed {report.FailureSummary} - nothing was kept");
