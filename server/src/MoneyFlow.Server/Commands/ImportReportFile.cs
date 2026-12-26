using MoneyFlow.Server.SheetsImport;
using static MoneyFlow.Server.Commands.ExtractionCommand;

namespace MoneyFlow.Server.Commands;

/// <summary>The report of `sheets:import`: the cells and the totals to look at in the sheets.</summary>
internal static class ImportReportFile
{
    public const string Name = "import-report.md";

    /// <summary>Writes the text of the report.</summary>
    /// <param name="extraction">The sheets.</param>
    /// <returns>The Markdown.</returns>
    public static string Text(Extraction extraction) =>
        string.Join(
            '\n',
            [
                "# Sheets import report",
                "",
                $"Written by `money-flow {SheetsImportCommand.Name}`. It names cells of the private budget sheets: keep it out of git.",
                "",
                $"## Cells with no record ({extraction.Skipped.Count})",
                "",
                "| File | Sheet | Range | Seen |",
                "| --- | --- | --- | --- |",
                .. extraction.Skipped.Select(cell =>
                    $"| {Cell(cell.File)} | {Cell(cell.Sheet)} | {Cell(cell.Range)} | {Cell(cell.Seen)} |"
                ),
                "",
                $"## Files whose totals do not match their records ({extraction.Mismatches.Count})",
                "",
                "| File | Failing totals |",
                "| --- | --- |",
                .. extraction.Mismatches.Select(file =>
                    $"| {Cell(file.File)} | {string.Join(", ", file.Failing.Select(Cell))} |"
                ),
                "",
            ]
        );
}
