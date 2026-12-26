namespace MoneyFlow.Server.SheetsImport;

/// <summary>How to run a checked import.</summary>
/// <param name="DryRun">Whether to keep nothing.</param>
/// <param name="AcceptLost">Whether marks may be lost.</param>
/// <param name="KeepBoth">Whether a purchase may count twice.</param>
internal sealed record CheckedImportOptions(bool DryRun = false, bool AcceptLost = false, bool KeepBoth = false);

/// <summary>What a checked import did.</summary>
/// <param name="Import">The import; refused when the check stopped it.</param>
/// <param name="Report">The check, or null when nothing was loaded.</param>
internal sealed record CheckedImportResult(ImportResult Import, CheckReport? Report);

/// <summary>
/// Imports the sheets and saves only what passes: the loaded rows equal the extraction, no mark is lost and no purchase
/// may count twice. The options open the last two, never the first.
/// </summary>
/// <param name="importer">Loads the sheets.</param>
internal sealed class CheckedImport(SheetImporter importer)
{
    /// <summary>Runs an import.</summary>
    /// <param name="username">The user.</param>
    /// <param name="extraction">The sheets.</param>
    /// <param name="options">How to run it.</param>
    /// <returns>What it did.</returns>
    /// <exception cref="ExtractionError">An amount or a currency is wrong; nothing is saved.</exception>
    public async Task<CheckedImportResult> RunAsync(
        string username,
        Extraction extraction,
        CheckedImportOptions options
    )
    {
        CheckReport? report = null;
        var result = await importer.ImportAsync(username, extraction, new ImportOptions(options.DryRun, ReviewAsync));

        return new CheckedImportResult(result, report);

        async Task<bool> ReviewAsync(ImportScope scope, ImportCounts counts)
        {
            report = await ImportCheck.RunAsync(scope, extraction);

            return report.Passed
                && (options.AcceptLost || counts.LostMarks.Count == 0)
                && (options.KeepBoth || counts.Doubled.Count == 0);
        }
    }
}
