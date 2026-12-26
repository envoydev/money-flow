using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Commands;

/// <summary>The lines that `sheets:import` prints: counts and ids, never a label or an amount.</summary>
internal static class ImportLines
{
    public const string DryRun = "--dry-run";
    public const string AcceptLost = "--accept-lost";
    public const string KeepBoth = "--keep-both";

    /// <summary>Says what the import loaded.</summary>
    /// <param name="counts">The counts.</param>
    /// <param name="extraction">The sheets.</param>
    /// <returns>The lines.</returns>
    public static List<string> CountsOf(ImportCounts counts, Extraction extraction) =>
        [
            $"records {counts.Records}, balances {counts.Balances}, flags {counts.Flags}, "
                + $"skipped cells {extraction.Skipped.Count}, total mismatches {extraction.Mismatches.Count} files",
            $"cells to settle: {counts.Cells.ToSettle}, totals failing: {counts.TotalsFailing}, "
                + $"classifications kept: {counts.ClassificationsKept}, lost: {counts.ClassificationsLost}, "
                + $"paid bills kept: {counts.PaidBillsKept}",
            $"marks moved: {counts.MarksMoved}, lost: {counts.LostMarks.Count}, "
                + $"bills paid in the sheet: {counts.BillsPaidInSheet.Count}",
            $"texts translated by known words {counts.Texts.Translated}, "
                + $"no translation yet {counts.Texts.Untranslated}",
            .. AccountsOf(counts, extraction),
        ];

    /// <summary>
    /// Says what to look at. A record is named by the id that opens it in the app: the new one only after a saved load.
    /// </summary>
    /// <param name="counts">The counts.</param>
    /// <param name="saved">Whether the load is saved.</param>
    /// <returns>The lines.</returns>
    public static List<string> WarningsOf(ImportCounts counts, bool saved)
    {
        var lines = new List<string>();
        if (counts.Cells.SettledGone > 0)
        {
            lines.Add($"warning: {counts.Cells.SettledGone} settled cells are gone from the sheets");
        }

        if (counts.Cells.SettledReopened > 0)
        {
            lines.Add(
                $"warning: {counts.Cells.SettledReopened} settled cells are open again, look at them in Settings"
            );
        }

        if (counts.BillsPaidInSheet is { Count: > 0 } bills)
        {
            var ids = string.Join(", ", bills.Select(bill => saved ? bill.Is : bill.Was));
            lines.Add($"warning: {bills.Count} bills are paid in the sheet, your account and day are dropped: {ids}");
        }

        if (saved && counts.LostMarks.Count > 0)
        {
            lines.Add($"warning: {counts.LostMarks.Count} records lost their marks");
        }

        return lines;
    }

    /// <summary>Says why nothing was saved, and what the user can do.</summary>
    /// <param name="counts">The counts.</param>
    /// <param name="report">The check.</param>
    /// <param name="options">What the user allowed.</param>
    /// <returns>The lines.</returns>
    public static List<string> StopsOf(ImportCounts counts, CheckReport report, CheckedImportOptions options)
    {
        var lines = new List<string>();
        if (!report.Passed)
        {
            lines.Add($"stopped: {report.FailureSummary}");
        }

        if (counts.LostMarks is { Count: > 0 } lost && !options.AcceptLost)
        {
            lines.Add(
                $"stopped: {lost.Count} records would lose their marks: {string.Join(", ", lost)} - "
                    + $"look at them, then load with {AcceptLost}"
            );
        }

        if (counts.Doubled is { Count: > 0 } doubled && !options.KeepBoth)
        {
            var pairs = string.Join(", ", doubled.Select(pair => $"{pair.RecordId} (cell {pair.Range})"));
            lines.Add(
                $"stopped: {doubled.Count} records you added may count twice: {pairs} - if it is the same purchase, "
                    + $"delete the record you added and load again; {KeepBoth} keeps both"
            );
        }

        return [.. lines, "nothing saved"];
    }

    private static List<string> AccountsOf(ImportCounts counts, Extraction extraction)
    {
        if (extraction.PaidFrom is null)
        {
            return ["paid-from.json is missing, no account is given"];
        }

        var (paid, accounts) = (counts.PaidFrom, counts.Accounts);
        List<string> lines =
        [
            $"paid from: bank {paid.Bank}, probably {paid.Guess}, chosen by you {paid.Chosen}, saving {paid.Saving}, "
                + $"no account {paid.None}",
            $"balances from the banks: {accounts.BalancesSet} set, {accounts.BalancesKept} kept",
        ];
        if (accounts.MatchedByName > 0)
        {
            lines.Add($"accounts matched by name: {accounts.MatchedByName}");
        }

        return lines;
    }
}
