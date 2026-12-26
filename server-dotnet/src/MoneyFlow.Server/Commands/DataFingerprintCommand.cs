using MoneyFlow.Server.DataFingerprint;

namespace MoneyFlow.Server.Commands;

/// <summary>`data:fingerprint`: proves that an update lost no data, with counts and checksums only.</summary>
internal static class DataFingerprintCommand
{
    public const string Name = "data:fingerprint";

    private const string Save = "--save";
    private const string Compare = "--compare";

    /// <summary>Runs the command.</summary>
    /// <param name="args">Nothing, or `--save` or `--compare` with a file.</param>
    /// <param name="tools">What the command works with.</param>
    /// <returns>The exit code: 0 when it was printed or saved, or when nothing differs.</returns>
    public static async Task<int> RunAsync(string[] args, CommandTools tools)
    {
        if (args is not ([] or [Save or Compare, { Length: > 0 }]))
        {
            tools.Err($"usage: money-flow {Name} [{Save} <file> | {Compare} <file>]");

            return 1;
        }

        try
        {
            return await RunAsync(args.ElementAtOrDefault(0), args.ElementAtOrDefault(1) ?? string.Empty, tools);
        }
#pragma warning disable CA1031 // Whatever stops the command is named on the terminal and becomes the exit code.
        catch (Exception error)
#pragma warning restore CA1031
        {
            tools.Err(FailureLine(error));

            return 1;
        }
    }

    private static async Task<int> RunAsync(string? mode, string file, CommandTools tools)
    {
        var saved = mode == Compare ? await FingerprintFile.ReadAsync(file) : null;
        var now = await Fingerprint.TakeAsync(tools.Database);
        foreach (var (name, value) in now)
        {
            tools.Out($"{name}: {value}");
        }

        if (mode == Save)
        {
            await FingerprintFile.SaveAsync(file, now);
            tools.Out("saved");
        }

        return saved is null ? 0 : ShowDifferences(Fingerprint.Differing(saved, now), tools);
    }

    private static int ShowDifferences(IReadOnlyList<string> differing, CommandTools tools)
    {
        foreach (var name in differing)
        {
            tools.Out($"differs: {name}");
        }

        tools.Out($"{differing.Count} differences");

        return differing.Count == 0 ? 0 : 1;
    }

    private static string FailureLine(Exception error)
    {
        if (CommandError.IsFileThere(error))
        {
            return "the file exists already - nothing saved";
        }

        if (error is not SavedFileError)
        {
            return $"fingerprint failed: {CommandError.Label(error)} - nothing compared";
        }

        var cause = error.InnerException is { } inner ? $" ({CommandError.Label(inner)})" : string.Empty;

        return $"{error.Message}{cause} - nothing compared";
    }
}
