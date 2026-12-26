using MoneyFlow.Server.BankAdd;
using MoneyFlow.Server.Files;

namespace MoneyFlow.Server.Commands;

/// <summary>`bank:add`: adds the marked payments of the bank for one user, each once.</summary>
internal static class BankAddCommand
{
    public const string Name = "bank:add";

    private const string DryRun = "--dry-run";
    private const string KeepBoth = "--keep-both";

    /// <summary>Runs the command.</summary>
    /// <param name="args">The user name, the file and the flags.</param>
    /// <param name="tools">What the command works with.</param>
    /// <returns>The exit code: 0 when the whole file was taken.</returns>
    public static async Task<int> RunAsync(string[] args, CommandTools tools)
    {
        if (FileCommand.Parse(args, DryRun, KeepBoth) is not { } input)
        {
            tools.Err($"usage: money-flow {Name} <username> <to-add.json> [{DryRun}] [{KeepBoth}]");

            return 1;
        }

        return await FileCommand.TryAsync(
            () => AddAsync(input, tools),
            tools,
            new FailureWords("adding", "nothing added")
        );
    }

    private static async Task<int> AddAsync(FileCommand input, CommandTools tools)
    {
        var rows = BankRow.ReadAll(await SourceText.ReadAsync(input.Path));
        var load = new BankLoad(rows, input.Flags.Contains(DryRun), input.Flags.Contains(KeepBoth));
        if (await BankRowStore.AddAsync(tools.Database, input.Username, load) is not { } done)
        {
            tools.Err($"no user {input.Username} - nothing added");

            return 1;
        }

        tools.Out(
            $"added {done.Added}, already there {done.AlreadyThere}, may be typed in the app {done.TypedInApp.Count}"
        );
        foreach (var typed in done.TypedInApp)
        {
            tools.Err(
                $"row {typed.Position} may be record {string.Join(" or ", typed.RecordIds)}, look at it in the app; "
                    + $"{KeepBoth} adds the row too"
            );
        }

        if (load.DryRun)
        {
            tools.Out("dry run - nothing saved");
        }

        return 0;
    }
}
