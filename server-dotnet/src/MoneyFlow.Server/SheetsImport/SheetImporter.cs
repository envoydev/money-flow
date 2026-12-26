using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Looks at the loaded rows on the import's own transaction.</summary>
/// <param name="scope">The import.</param>
/// <param name="counts">What it loaded.</param>
/// <returns>False to undo the load.</returns>
internal delegate Task<bool> ImportReview(ImportScope scope, ImportCounts counts);

/// <summary>How to run an import.</summary>
/// <param name="DryRun">Whether to go through every statement and then keep nothing.</param>
/// <param name="Review">Who looks at the loaded rows; with none they are always kept.</param>
internal sealed record ImportOptions(bool DryRun = false, ImportReview? Review = null);

/// <summary>Loads the extraction of the sheets for one user, in one transaction.</summary>
/// <param name="database">The database.</param>
internal sealed class SheetImporter(Database database)
{
    /// <summary>Runs an import.</summary>
    /// <param name="username">The user.</param>
    /// <param name="extraction">The sheets.</param>
    /// <param name="options">How to run it.</param>
    /// <returns>What it did.</returns>
    /// <exception cref="ExtractionError">An amount or a currency is wrong; nothing is saved.</exception>
    public Task<ImportResult> ImportAsync(string username, Extraction extraction, ImportOptions options) =>
        database.InTransactionAsync(
            session => LoadAsync(session, username, (extraction, options.Review)),
            result => result.Outcome == ImportOutcome.Loaded && !options.DryRun
        );

    /// <summary>The lock on the row of the user makes two imports for one user run one after the other.</summary>
    private static async Task<ImportResult> LoadAsync(
        ISqlSession session,
        string username,
        (Extraction Extraction, ImportReview? Review) import
    )
    {
        var users = await session.QueryAsync(
            "SELECT id FROM users WHERE username = $1 FOR UPDATE",
            row => row.Number("id"),
            username
        );
        if (users.Count == 0)
        {
            return new ImportResult(ImportOutcome.NoUser);
        }

        var scope = new ImportScope(session, users[0]);
        if (await SourceCells.ClaimedByAnotherAsync(scope, import.Extraction))
        {
            return new ImportResult(ImportOutcome.Claimed);
        }

        var counts = await ExtractionLoad.RunAsync(scope, import.Extraction);
        var accepted = import.Review is null || await import.Review(scope, counts);

        return new ImportResult(accepted ? ImportOutcome.Loaded : ImportOutcome.Refused, counts);
    }
}
