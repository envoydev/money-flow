using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Commands;

/// <summary>`sheets:import`: loads the extraction of the old sheets for one user.</summary>
internal static class SheetsImportCommand
{
    public const string Name = "sheets:import";
    public const string Stopped = "nothing loaded";

    /// <summary>Runs the command.</summary>
    /// <param name="args">The user name, the folder of the extraction and the flags.</param>
    /// <param name="tools">What the command works with.</param>
    /// <returns>The exit code: 0 when the sheets are loaded, or would be on a dry run.</returns>
    public static async Task<int> RunAsync(string[] args, CommandTools tools)
    {
        string[] flags = [ImportLines.DryRun, ImportLines.AcceptLost, ImportLines.KeepBoth];
        if (FileCommand.Parse(args, flags) is not { } input)
        {
            var known = string.Join(' ', flags.Select(flag => $"[{flag}]"));
            tools.Err($"usage: money-flow {Name} <username> <extraction-dir> {known}");

            return 1;
        }

        return await ExtractionCommand.TryAsync(
            () => ImportAsync(input, tools),
            tools,
            new FailureWords("import", Stopped)
        );
    }

    private static async Task<int> ImportAsync(FileCommand input, CommandTools tools)
    {
        var options = new CheckedImportOptions(
            input.Flags.Contains(ImportLines.DryRun),
            input.Flags.Contains(ImportLines.AcceptLost),
            input.Flags.Contains(ImportLines.KeepBoth)
        );
        var extraction = await ExtractionReader.ReadAsync(input.Path);
        var import = new CheckedImport(new SheetImporter(tools.Database));
        var result = await import.RunAsync(input.Username, extraction, options);
        if (result is not { Import.Counts: { } counts, Report: { } report })
        {
            tools.Err(
                result.Import.Outcome == ImportOutcome.NoUser
                    ? $"no user {input.Username} - {Stopped}"
                    : $"these sheets are imported for another user - {Stopped}"
            );

            return 1;
        }

        var loaded = result.Import.Outcome == ImportOutcome.Loaded;
        ImportLines.CountsOf(counts, extraction).ForEach(tools.Out);
        ImportLines.WarningsOf(counts, saved: loaded && !options.DryRun).ForEach(tools.Err);
        if (!loaded)
        {
            ImportLines.StopsOf(counts, report, options).ForEach(tools.Err);

            return 1;
        }

        return await FinishAsync((input.Path, extraction), tools, options.DryRun);
    }

    private static async Task<int> FinishAsync(
        (string Folder, Extraction Extraction) source,
        CommandTools tools,
        bool dryRun
    )
    {
        if (dryRun)
        {
            tools.Out("dry run - nothing saved");

            return 0;
        }

        var path = Path.Join(source.Folder, ImportReportFile.Name);

        return await ExtractionCommand.SaveReportAsync(
            (path, ImportReportFile.Text(source.Extraction)),
            tools,
            "loaded"
        )
            ? 0
            : 1;
    }
}
