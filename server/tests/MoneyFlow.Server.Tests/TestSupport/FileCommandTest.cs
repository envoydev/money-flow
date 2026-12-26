using System.Text.Json;
using MoneyFlow.Server.Commands;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>Runs a command that loads a file for one user.</summary>
public abstract class FileCommandTest(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private readonly DirectoryInfo _folder = Directory.CreateTempSubdirectory("mf-file-");

    private protected TestDatabase Test { get; } = test;

    private protected TestUser Alice { get; private set; } = null!;

    public async ValueTask InitializeAsync()
    {
        await Test.ClearUsersAsync();
        Alice = await TestUsers.AddAsync(Test.Database, "alice");
    }

    public ValueTask DisposeAsync()
    {
        _folder.Delete(recursive: true);
        GC.SuppressFinalize(this);

        return ValueTask.CompletedTask;
    }

    private protected abstract Task<int> CommandAsync(string[] args, CommandTools tools);

    /// <summary>Runs the command for alice on a file with this content; a text is written as it is.</summary>
    private protected Task<CommandRun> LoadAsync(object content, params string[] flags) =>
        LoadForAsync("alice", content, flags);

    private protected async Task<CommandRun> LoadForAsync(string username, object content, params string[] flags)
    {
        var file = Path.Combine(_folder.FullName, $"{Guid.NewGuid()}.json");
        var text = content as string ?? JsonSerializer.Serialize(content, JsonSerializerOptions.Web);
        await File.WriteAllTextAsync(file, text, TestContext.Current.CancellationToken);

        return await RunAsync([username, file, .. flags]);
    }

    private protected Task<CommandRun> RunAsync(params string[] args) =>
        CommandRun.OfAsync(Test.Database, tools => CommandAsync(args, tools));
}
