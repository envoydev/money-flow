using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0005Tests(EmptyTestDatabase test) : MigrationTest(test, 5)
{
    private const string Archived = "SELECT archived_at FROM storages ORDER BY id";
    private const string OneOpen = """[{"archived_at":null}]""";

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await UpAsync();
        await AddStorageAsync(await AddUserAsync());
    }

    [Fact]
    public async Task Leave_A_Storage_Open_When_It_Is_New() => Assert.Equal(OneOpen, await RowsAsync(Archived));

    [Fact]
    public async Task Keep_The_Storages_When_It_Goes_Down_And_Up()
    {
        await DownAsync();
        Assert.DoesNotContain("archived_at", await ColumnsAsync("storages"));
        Assert.Equal("1", await CountAsync("storages"));

        await UpAsync();

        Assert.Equal(OneOpen, await RowsAsync(Archived));
    }
}
