using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Commands;

/// <summary>Every command of the program by its name.</summary>
internal static class CommandTable
{
    private static readonly Dictionary<string, Func<string[], Task<int>>> Commands = new(StringComparer.Ordinal)
    {
        ["start"] = _ => ServerProcess.RunAsync(),
        ["migrate"] = _ => MigrateCommand.RunAsync(),
    };

    /// <summary>Runs the command that the first argument names.</summary>
    /// <param name="args">The arguments of the program.</param>
    /// <returns>The exit code.</returns>
    public static Task<int> RunAsync(string[] args)
    {
        if (args.Length > 0 && Commands.TryGetValue(args[0], out var command))
        {
            return command(args[1..]);
        }

        Console.Error.WriteLine($"usage: money-flow <{string.Join(" | ", Commands.Keys)}>");

        return Task.FromResult(1);
    }
}
