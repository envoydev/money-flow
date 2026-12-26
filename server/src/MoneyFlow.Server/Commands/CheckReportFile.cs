using MoneyFlow.Server.Http;
using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Commands;

/// <summary>The report of `sheets:check`: every difference with its place in the sheets.</summary>
internal static class CheckReportFile
{
    public const string Name = "migration-check.md";

    /// <summary>Writes the text of the report.</summary>
    /// <param name="report">The check.</param>
    /// <param name="extraction">The sheets.</param>
    /// <returns>The Markdown.</returns>
    public static string Text(CheckReport report, Extraction extraction)
    {
        var records = extraction.Records.ToDictionary(record => record.Id, StringComparer.Ordinal);

        return string.Join(
            '\n',
            [
                "# Migration check report",
                "",
                $"Written by `money-flow {SheetsCheckCommand.Name}`. It names cells and labels of the private budget sheets: keep it out of git.",
                "Sums are in minor units (cents).",
                "",
                $"## Differences ({report.Differences.Count})",
                "",
                "| Kind | Extract id | Field | File | Sheet | Range | Item | Text |",
                "| --- | --- | --- | --- | --- | --- | --- | --- |",
                .. report.Differences.Select(difference => RowOf(difference, records)),
                "",
                $"## Category totals that differ ({report.CategoryTotals.Differing.Count})",
                "",
                .. TableOf(report.CategoryTotals),
                "",
                $"## Label totals that differ ({report.TagTotals.Differing.Count})",
                "",
                .. TableOf(report.TagTotals),
                "",
                $"## Daily and mandatory records with no label ({report.MissingLabels.Count})",
                "",
                .. TableOf(report.MissingLabels),
                "",
                $"## Many-item rows kept whole - their items do not add up ({report.KeptWhole.Count})",
                "",
                .. TableOf(report.KeptWhole),
                "",
                $"## Labels with no record ({report.TagsWithNoRecord.Count})",
                "",
                .. report.TagsWithNoRecord.Select(name => $"- {Cell(name)}"),
                "",
            ]
        );
    }

    private static string RowOf(Difference difference, Dictionary<string, ExtractedRecord> records)
    {
        var place = records.TryGetValue(difference.ExtractId, out var record)
            ? $"{PlaceOf(record)} | {Cell(record.Label)}"
            : " |  |  |  | ";

        return $"| {ApiJson.Name(difference.Kind)} | {difference.ExtractId} | {difference.Field} | {place} |";
    }

    private static IEnumerable<string> TableOf(IReadOnlyList<ExtractedRecord> records) =>
        [
            "| File | Sheet | Range | Item | Category | Text |",
            "| --- | --- | --- | --- | --- | --- |",
            .. records.Select(record => $"| {PlaceOf(record)} | {Cell(record.Category)} | {Cell(record.Label)} |"),
        ];

    private static IEnumerable<string> TableOf(GroupTotals totals) =>
        [
            "| Name | Direction | Currency | Expected count, sum | Found count, sum |",
            "| --- | --- | --- | --- | --- |",
            .. totals.Differing.Select(group =>
                $"| {Cell(group.Name)} | {group.Direction} | {group.Currency} | "
                + $"{group.Expected.Count}, {group.Expected.SumMinor} | {group.Found.Count}, {group.Found.SumMinor} |"
            ),
        ];

    private static string PlaceOf(ExtractedRecord record)
    {
        var (file, sheet, range, item) = record.Source;

        return $"{Cell(file)} | {Cell(sheet)} | {Cell(range)} | {(item == 0 ? string.Empty : item)}";
    }

    private static string Cell(string? text) => ExtractionCommand.Cell(text ?? string.Empty).Replace('\n', ' ');
}
