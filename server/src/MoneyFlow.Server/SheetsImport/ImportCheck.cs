using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Checks the import of one user against the extraction, and changes nothing.</summary>
internal static class ImportCheck
{
    /// <summary>Checks the rows that a transaction sees, for example the ones it just loaded.</summary>
    /// <param name="scope">The user and the transaction.</param>
    /// <param name="extraction">The extraction.</param>
    /// <returns>What differs.</returns>
    /// <exception cref="ExtractionError">A currency is unknown or cannot hold an amount.</exception>
    public static async Task<CheckReport> RunAsync(ImportScope scope, Extraction extraction)
    {
        var exponents = await CurrencyExponents.ReadAsync(scope.Session);

        return ImportComparison.Of(extraction, await ImportedRows.ReadAsync(scope), exponents);
    }

    /// <summary>Checks the saved rows of a user, in a transaction that can only read.</summary>
    /// <param name="database">The database.</param>
    /// <param name="username">The user.</param>
    /// <param name="extraction">The extraction.</param>
    /// <returns>What differs, or null when there is no such user.</returns>
    /// <exception cref="ExtractionError">A currency is unknown or cannot hold an amount.</exception>
    public static Task<CheckReport?> RunAsync(Database database, string username, Extraction extraction) =>
        database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync("SET TRANSACTION READ ONLY");
            var users = await session.QueryAsync(
                "SELECT id FROM users WHERE username = $1",
                row => row.Number("id"),
                username
            );

            return users.Count == 0 ? null : await RunAsync(new ImportScope(session, users[0]), extraction);
        });
}
