using MoneyFlow.Server.Files;
using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.Commands;

/// <summary>`texts:translate`: loads the Ukrainian texts of notes and balance names for one user.</summary>
internal static class TextsTranslateCommand
{
    public const string Name = "texts:translate";

    private const string DryRun = "--dry-run";

    /// <summary>Runs the command.</summary>
    /// <param name="args">The user name, the file and the flag.</param>
    /// <param name="tools">What the command works with.</param>
    /// <returns>The exit code: 0 when the whole file was taken.</returns>
    public static async Task<int> RunAsync(string[] args, CommandTools tools)
    {
        if (FileCommand.Parse(args, DryRun) is not { } input)
        {
            tools.Err($"usage: money-flow {Name} <username> <texts.json> [{DryRun}]");

            return 1;
        }

        return await FileCommand.TryAsync(
            () => LoadAsync(input, tools),
            tools,
            new FailureWords("translating", "nothing saved")
        );
    }

    private static async Task<int> LoadAsync(FileCommand input, CommandTools tools)
    {
        var dryRun = input.Flags.Contains(DryRun);
        var texts = TextTranslation.ReadAll(await SourceText.ReadAsync(input.Path));
        var load = new TextLoad(texts, dryRun);
        if (await TextStore.TranslateAsync(tools.Database, input.Username, load) is not { } done)
        {
            tools.Err($"no user {input.Username} - nothing saved");

            return 1;
        }

        tools.Out($"added {done.Saved.Added}, changed {done.Saved.Changed}, same {done.Saved.Same}");
        tools.Out($"no translation yet: {done.Untranslated} texts");
        if (dryRun)
        {
            tools.Out("dry run - nothing saved");
        }

        return 0;
    }
}
