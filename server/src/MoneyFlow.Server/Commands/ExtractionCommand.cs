using MoneyFlow.Server.Files;
using MoneyFlow.Server.SheetsImport;
using Npgsql;

namespace MoneyFlow.Server.Commands;

/// <summary>What the two commands on an extraction share.</summary>
internal static class ExtractionCommand
{
    /// <summary>Runs the work and names what stops it, never the row or the text that did.</summary>
    /// <param name="work">The work, which gives the exit code.</param>
    /// <param name="tools">Where the reason goes.</param>
    /// <param name="words">The words of the command.</param>
    /// <returns>The exit code.</returns>
    public static async Task<int> TryAsync(Func<Task<int>> work, CommandTools tools, FailureWords words)
    {
        try
        {
            return await work();
        }
#pragma warning disable CA1031 // Whatever stops the command is named on the terminal and becomes the exit code.
        catch (Exception error)
#pragma warning restore CA1031
        {
            var reason = error switch
            {
                ExtractionError => $"bad extraction - {error.Message}",
                PostgresException => CommandError.Label(error),
                _ => $"{words.Work} failed: {CommandError.Label(error)}",
            };
            tools.Err($"{reason} - {words.Stopped}");

            return 1;
        }
    }

    /// <summary>Writes the report of a command beside the files of the extraction.</summary>
    /// <param name="report">Its path and its text.</param>
    /// <param name="tools">Where the result goes.</param>
    /// <param name="done">What the command did before it, for the line of a failure.</param>
    /// <returns>True when it is written.</returns>
    public static async Task<bool> SaveReportAsync((string Path, string Text) report, CommandTools tools, string done)
    {
        try
        {
            await SourceText.WriteAsync(report.Path, report.Text);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            tools.Err($"{done}, but the report could not be written to {report.Path}: {CommandError.Label(error)}");

            return false;
        }

        tools.Out($"report written to {report.Path}");

        return true;
    }

    /// <summary>Makes a text safe for a cell of a Markdown table.</summary>
    /// <param name="text">The text.</param>
    /// <returns>The text with its bars escaped.</returns>
    public static string Cell(string text) => text.Replace("|", "\\|", StringComparison.Ordinal);
}
