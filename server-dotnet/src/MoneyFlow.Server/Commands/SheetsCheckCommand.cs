using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Commands;

/// <summary>`sheets:check`: compares the import of one user with the extraction and changes nothing.</summary>
internal static class SheetsCheckCommand
{
    public const string Name = "sheets:check";
    public const string Stopped = "nothing checked";

    /// <summary>Runs the command.</summary>
    /// <param name="args">The user name and the folder of the extraction.</param>
    /// <param name="tools">What the command works with.</param>
    /// <returns>The exit code: 0 only when everything matches.</returns>
    public static async Task<int> RunAsync(string[] args, CommandTools tools)
    {
        if (FileCommand.Parse(args) is not { } input)
        {
            tools.Err($"usage: money-flow {Name} <username> <extraction-dir>");

            return 1;
        }

        return await ExtractionCommand.TryAsync(
            () => CheckAsync(input, tools),
            tools,
            new FailureWords("check", Stopped)
        );
    }

    private static async Task<int> CheckAsync(FileCommand input, CommandTools tools)
    {
        var extraction = await ExtractionReader.ReadAsync(input.Path);
        if (await ImportCheck.RunAsync(tools.Database, input.Username, extraction) is not { } report)
        {
            tools.Err($"no user {input.Username} - {Stopped}");

            return 1;
        }

        SummaryOf(report).ForEach(tools.Out);
        var path = Path.Join(input.Path, CheckReportFile.Name);
        if (
            !await ExtractionCommand.SaveReportAsync((path, CheckReportFile.Text(report, extraction)), tools, "checked")
        )
        {
            return 1;
        }

        tools.Out(report.Passed ? "result: the database matches the extraction" : "result: differences found");

        return report.Passed ? 0 : 1;
    }

    private static List<string> SummaryOf(CheckReport report) =>
        [
            LineOf("records", report.Records),
            LineOf("balances", report.Balances),
            LineOf("flags", report.Flags),
            $"differences: {report.Differences.Count} ({FieldsOf(report)})",
            $"category totals: {report.CategoryTotals.Groups} groups, {report.CategoryTotals.Differing.Count} differ",
            $"label totals: {report.TagTotals.Groups} groups, {report.TagTotals.Differing.Count} differ",
            $"missing labels: {report.MissingLabels.Count} daily or mandatory records with no label",
            $"kept whole: {report.KeptWhole.Count} many-item rows",
            $"labels with no record: {report.TagsWithNoRecord.Count}",
            $"classified by you: {report.ClassifiedByYou} records keep the category and labels you set",
            $"paid by you: {report.PaidByYou} bills are paid in the app and still planned in a sheet",
        ];

    private static string LineOf(string name, Tally tally) =>
        $"{name}: expected {tally.Expected}, in database {tally.Found}, matching {tally.Matching}";

    private static string FieldsOf(CheckReport report)
    {
        string[] fields = [.. RowComparison.RecordFields, "kind", Difference.Missing, Difference.Extra];

        return string.Join(
            ", ",
            fields.Select(field => $"{field} {report.Differences.Count(difference => difference.Field == field)}")
        );
    }
}
