using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>What a command answered and printed.</summary>
internal sealed record CommandRun(int Code, IReadOnlyList<string> Out, IReadOnlyList<string> Err)
{
    /// <summary>Everything that it printed.</summary>
    public string Text => string.Join('\n', Out.Concat(Err));

    /// <summary>Runs a command.</summary>
    public static async Task<CommandRun> OfAsync(Database database, Func<CommandTools, Task<int>> command)
    {
        var output = new List<string>();
        var errors = new List<string>();
        var code = await command(new CommandTools(database, output.Add, errors.Add));

        return new CommandRun(code, output, errors);
    }

    /// <summary>Runs a command that asks questions; a question with no answer left gets an empty one.</summary>
    public static Task<CommandRun> AskingAsync(
        Database database,
        Func<CommandTools, Func<string, string>, Task<int>> command,
        params string[] answers
    )
    {
        var left = new Queue<string>(answers);

        return OfAsync(database, tools => command(tools, _ => left.TryDequeue(out var answer) ? answer : string.Empty));
    }
}
