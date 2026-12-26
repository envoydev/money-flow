using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0018Tests(EmptyTestDatabase test) : MigrationTest(test, 18)
{
    private long _user;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
    }

    [Fact]
    public async Task Mark_No_Record_When_It_Was_There_Before()
    {
        await AddRecordAsync(_user);
        await LeaveOutAsync(await AddRecordAsync(_user));

        await UpAsync();

        Assert.Equal(
            """[{"counted":true,"came_back":false},{"counted":false,"came_back":false}]""",
            await RowsAsync("SELECT counted, came_back FROM records ORDER BY id")
        );
    }

    [Fact]
    public async Task Refuse_Money_That_Came_Back_When_It_Still_Counts()
    {
        await UpAsync();
        var id = await AddRecordAsync(_user);

        await RefusesAsync(CheckViolation, () => RunAsync("UPDATE records SET came_back = TRUE WHERE id = $1", id));
        Assert.Equal(1, await RunAsync("UPDATE records SET came_back = TRUE, counted = FALSE WHERE id = $1", id));
    }

    [Fact]
    public async Task Keep_What_Counts_When_It_Goes_Down()
    {
        await UpAsync();
        var id = await AddRecordAsync(_user);
        await RunAsync("UPDATE records SET came_back = TRUE, counted = FALSE WHERE id = $1", id);

        await DownAsync();

        Assert.Equal("""[{"counted":false}]""", await RowsAsync("SELECT counted FROM records"));
        Assert.DoesNotContain("came_back", await ColumnsAsync("records"));
    }

    private Task<int> LeaveOutAsync(long id) => RunAsync("UPDATE records SET counted = FALSE WHERE id = $1", id);
}
