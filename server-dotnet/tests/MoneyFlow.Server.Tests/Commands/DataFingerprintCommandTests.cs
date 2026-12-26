using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.DataFingerprint;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class DataFingerprintCommandTests(EmptyTestDatabase test) : FingerprintTest(test)
{
    private readonly DirectoryInfo _folder = Directory.CreateTempSubdirectory("mf-fingerprint-");

    private string SavedFile => Path.Combine(_folder.FullName, "saved.json");

    public override ValueTask DisposeAsync()
    {
        _folder.Delete(recursive: true);

        return base.DisposeAsync();
    }

    [Fact]
    public async Task Find_No_Difference_When_The_Data_Is_The_Same()
    {
        var saving = await RunCommandAsync("--save", SavedFile);
        var comparing = await RunCommandAsync("--compare", SavedFile);

        Assert.Equal((0, "saved"), (saving.Code, saving.Out[^1]));
        Assert.Equal((0, "0 differences"), (comparing.Code, comparing.Out[^1]));
        Assert.Empty(saving.Err.Concat(comparing.Err));
        Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, new FileInfo(SavedFile).UnixFileMode);
        var shown = saving.Text + comparing.Text + await ReadSavedAsync();
        Assert.DoesNotMatch("ZZ-|4200|zz-user", shown);
    }

    [Fact]
    public async Task Name_What_Differs_When_The_Data_Changed()
    {
        await RunCommandAsync("--save", SavedFile);
        await RunAsync("UPDATE records SET label = 'ZZ-other' WHERE id = 1");

        var run = await RunCommandAsync("--compare", SavedFile);

        Assert.Equal(1, run.Code);
        Assert.Equal(["differs: records", "differs: records by sheet cell", "2 differences"], run.Out.TakeLast(3));
    }

    [Fact]
    public async Task Keep_The_Saved_File_When_It_Exists_Already()
    {
        await RunCommandAsync("--save", SavedFile);
        var saved = await ReadSavedAsync();
        await RunAsync("DELETE FROM record_tags");

        var run = await RunCommandAsync("--save", SavedFile);

        Assert.Equal(1, run.Code);
        Assert.Equal(["the file exists already - nothing saved"], run.Err);
        Assert.Equal(saved, await ReadSavedAsync());
    }

    [Theory]
    [InlineData("--save")]
    [InlineData("--other", "x")]
    [InlineData("--compare", "a", "b")]
    public async Task Explain_Itself_When_The_Arguments_Are_Wrong(params string[] args)
    {
        var run = await RunCommandAsync(args);

        Assert.Equal(
            (1, "usage: money-flow data:fingerprint [--save <file> | --compare <file>]"),
            (run.Code, run.Text)
        );
    }

    [Theory]
    [InlineData(null, "the saved fingerprint could not be read (Error ENOENT) - nothing compared")]
    [InlineData("ZZ-secret", "the saved fingerprint could not be read (SyntaxError) - nothing compared")]
    [InlineData("[1, 2]", "the saved file holds no fingerprint - nothing compared")]
    [InlineData("{}", "the saved file holds no fingerprint - nothing compared")]
    [InlineData("""{"records":1}""", "the saved file holds no fingerprint - nothing compared")]
    public async Task Never_Pass_When_The_Saved_File_Is_No_Fingerprint(string? text, string refusal)
    {
        if (text is not null)
        {
            await File.WriteAllTextAsync(SavedFile, text, TestContext.Current.CancellationToken);
        }

        var run = await RunCommandAsync("--compare", SavedFile);

        Assert.Equal((1, refusal), (run.Code, run.Text));
    }

    private Task<CommandRun> RunCommandAsync(params string[] args) =>
        CommandRun.OfAsync(Test.Database, tools => DataFingerprintCommand.RunAsync(args, tools));

    private Task<string> ReadSavedAsync() => File.ReadAllTextAsync(SavedFile, TestContext.Current.CancellationToken);
}
