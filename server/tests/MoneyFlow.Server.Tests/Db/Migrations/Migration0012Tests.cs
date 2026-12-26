using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0012Tests(EmptyTestDatabase test) : MigrationTest(test, 12)
{
    private const string EveryRecord = "SELECT * FROM records ORDER BY id";

    private long _user;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
    }

    [Fact]
    public async Task Leave_Every_Record_As_It_Was_When_It_Goes_Up_And_Down()
    {
        await AddRecordAsync(_user, "planned");
        await AddRecordAsync(_user);
        var before = await RowsAsync(EveryRecord);

        await UpAsync();
        Assert.Equal(
            """[{"paid_on":null},{"paid_on":null}]""",
            await RowsAsync("SELECT paid_on FROM records ORDER BY id")
        );
        await DownAsync();

        Assert.Equal(before, await RowsAsync(EveryRecord));
        await UpAsync();
        Assert.Equal("2", await CountAsync("records"));
    }

    [Fact]
    public async Task Refuse_A_Paid_Day_When_The_Row_Is_No_Spend()
    {
        var id = await AddRecordAsync(_user, "planned");
        await UpAsync();

        await RefusesAsync(
            CheckViolation,
            () => RunAsync("UPDATE records SET paid_on = '2026-11-21' WHERE id = $1", id),
            "records_paid_check"
        );
    }

    [Fact]
    public async Task Take_A_Paid_Bill_Back_To_Planned_When_It_Goes_Down()
    {
        var id = await AddRecordAsync(_user, "planned");
        await UpAsync();
        await RunAsync(
            "UPDATE records SET direction = 'spend', paid_on = '2026-11-21', storage_id = $2 WHERE id = $1",
            id,
            await AddStorageAsync(_user)
        );

        await DownAsync();

        Assert.Equal(
            """[{"direction":"planned","storage_id":null}]""",
            await RowsAsync("SELECT direction, storage_id FROM records")
        );
    }
}
