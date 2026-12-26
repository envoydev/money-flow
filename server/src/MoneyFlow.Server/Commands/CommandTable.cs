using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Commands;

/// <summary>Every command of the program by its name.</summary>
internal static class CommandTable
{
    private static readonly Dictionary<string, Func<string[], Task<int>>> Commands = new(StringComparer.Ordinal)
    {
        ["start"] = _ => ServerProcess.RunAsync(),
        [HealthCommand.Name] = _ => HealthCommand.RunAsync(Settings.FromEnvironment(), Console.Error),
        ["migrate"] = _ => MigrateCommand.RunAsync(),
        [UserAddCommand.Name] = args =>
            NewPasswordPrompt.UseAsync(UserAddCommand.Name, (tools, ask) => UserAddCommand.RunAsync(args, tools, ask)),
        [UserPasswordCommand.Name] = args =>
            NewPasswordPrompt.UseAsync(UserPasswordCommand.Name, (tools, ask) =>
                UserPasswordCommand.RunAsync(args, tools, ask)
            ),
        [BankAddCommand.Name] = args =>
            CommandTools.UseAsync("nothing added", tools => BankAddCommand.RunAsync(args, tools)),
        [TextsTranslateCommand.Name] = args =>
            CommandTools.UseAsync("nothing saved", tools => TextsTranslateCommand.RunAsync(args, tools)),
        [SheetsImportCommand.Name] = args =>
            CommandTools.UseAsync(SheetsImportCommand.Stopped, tools => SheetsImportCommand.RunAsync(args, tools)),
        [SheetsCheckCommand.Name] = args =>
            CommandTools.UseAsync(SheetsCheckCommand.Stopped, tools => SheetsCheckCommand.RunAsync(args, tools)),
        [DataFingerprintCommand.Name] = args =>
            CommandTools.UseAsync("nothing compared", tools => DataFingerprintCommand.RunAsync(args, tools)),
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
