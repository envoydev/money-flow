using Microsoft.Extensions.Logging;
using MoneyFlow.Server.App;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Seed;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Seed;

public sealed class FirstUserSeedTests(TestDatabase test) : ImportTest(test)
{
    private readonly LogCapture _log = new();
    private readonly List<string> _folders = [];

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await Database.ExecuteAsync("DELETE FROM users");
    }

    public override async ValueTask DisposeAsync()
    {
        _folders.ForEach(folder => Directory.Delete(folder, recursive: true));
        await _log.DisposeAsync();
        GC.SuppressFinalize(this);
        await base.DisposeAsync();
    }

    [Fact]
    public async Task Make_The_User_And_Load_The_Sheets_When_The_Database_Is_Empty()
    {
        await SeedAsync(await FolderAsync(new ExtractionFixture()));

        Assert.Equal((1, 3, 1), (await CountAsync("users"), await CountAsync("records"), await CountAsync("balances")));
        var hashes = await NamesAsync("SELECT password_hash AS name FROM users WHERE username = 'zz-owner'");
        Assert.True(PasswordHash.Verify(Assert.Single(hashes), TestUsers.Password));
        var line = Assert.Single(_log.Events("seed loaded"));
        Assert.Equal((3, 1, 2, 0), (Field("records"), Field("balances"), Field("flags"), Field("missingLabels")));
        Assert.True(Field("userId") > 0);

        int Field(string name) => line.GetProperty(name).GetInt32();
    }

    [Fact]
    public async Task Change_Nothing_When_It_Runs_Again_Though_The_Folder_Is_Gone()
    {
        await SeedAsync(await FolderAsync(new ExtractionFixture()));

        await SeedAsync("/nowhere/zz");

        Assert.Equal((1, 3), (await CountAsync("users"), await CountAsync("records")));
        Assert.Single(_log.Events("seed skipped - users exist"));
    }

    [Fact]
    public async Task Make_No_User_When_Another_One_Is_There()
    {
        await TestUsers.AddAsync(Database, "zz-other");

        await SeedAsync(await FolderAsync(new ExtractionFixture()));

        Assert.Equal((1, 0), (await CountAsync("users"), await CountAsync("records")));
    }

    [Fact]
    public async Task Make_One_User_When_Two_Servers_Start_At_Once()
    {
        var folder = await FolderAsync(new ExtractionFixture());

        await Task.WhenAll(SeedAsync(folder), SeedAsync(folder));

        Assert.Equal((1, 3), (await CountAsync("users"), await CountAsync("records")));
        Assert.Single(_log.Events("seed loaded"));
    }

    [Fact]
    public async Task Leave_No_User_When_A_File_Is_Missing()
    {
        var folder = await FolderAsync(new ExtractionFixture(), "records.jsonl");

        var error = await Assert.ThrowsAsync<ExtractionError>(() => SeedAsync(folder));

        Assert.Contains("records.jsonl", error.Message, StringComparison.Ordinal);
        Assert.Equal(0, await CountAsync("users"));
    }

    [Theory]
    [InlineData("""{"currency":"ZZZ"}""", typeof(ExtractionError), "currency")]
    [InlineData(
        """{"category":"saving-ZZ-bank","tags":["savings"]}""",
        typeof(SeedCheckError),
        "seed check did not pass (1 records, 0 balances, 0 flags, 0 category totals and 0 label totals differ) "
            + "- nothing was kept"
    )]
    public async Task Leave_No_User_When_The_Sheets_Cannot_Be_Loaded_Right(string change, Type kind, string words)
    {
        var folder = await FolderAsync(WithFirst(change));

        var error = await Record.ExceptionAsync(() => SeedAsync(folder));

        Assert.IsType(kind, error);
        Assert.Contains(words, error.Message, StringComparison.Ordinal);
        Assert.Equal((0, 0), (await CountAsync("users"), await CountAsync("records")));
    }

    private async Task SeedAsync(string folder)
    {
        using var logs = LoggerFactory.Create(logging => logging.AddProvider(_log.Provider()));
        var seed = new FirstUserSeed(logs.CreateLogger<FirstUserSeed>(), Database);
        await seed.RunAsync(new SeedConfig("zz-owner", TestUsers.Password, folder));
    }

    private async Task<string> FolderAsync(ExtractionFixture fixture, params string[] omit)
    {
        var folder = await fixture.WriteAsync(omit);
        _folders.Add(folder);

        return folder;
    }
}
