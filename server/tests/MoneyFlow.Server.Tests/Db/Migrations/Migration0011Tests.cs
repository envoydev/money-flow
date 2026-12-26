using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0011Tests(EmptyTestDatabase test) : MigrationTest(test, 11)
{
    private long _user;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
    }

    [Fact]
    public async Task Count_Every_Record_When_It_Is_Not_Left_Out_And_No_Leg_Of_A_Move()
    {
        await AddRecordAsync(_user, "transfer");
        await LabelAsync(await AddRecordAsync(_user, "transfer"), "Not_Counted");
        await AddLegAsync();

        await UpAsync();

        Assert.Equal(
            """[{"counted":true},{"counted":false},{"counted":false}]""",
            await RowsAsync("SELECT counted FROM records ORDER BY id")
        );
    }

    [Fact]
    public async Task Count_A_Record_When_It_Is_New()
    {
        await UpAsync();

        await AddRecordAsync(_user, "transfer");

        Assert.Equal("""[{"counted":true}]""", await RowsAsync("SELECT counted FROM records"));
    }

    [Fact]
    public async Task Keep_The_Records_When_It_Goes_Down()
    {
        await AddRecordAsync(_user, "transfer");
        await UpAsync();

        await DownAsync();

        Assert.Equal("1", await CountAsync("records"));
        Assert.DoesNotContain("counted", await ColumnsAsync("records"));
    }

    private Task<int> LabelAsync(long record, string label) =>
        RunAsync(
            """
            WITH named AS (INSERT INTO tags (user_id, name) VALUES ($1, $3) RETURNING id)
            INSERT INTO record_tags (user_id, record_id, tag_id) SELECT $1, $2, id FROM named
            """,
            _user,
            record,
            label
        );

    private async Task AddLegAsync()
    {
        var bank = await AddStorageAsync(_user);
        var move = await IdAsync("INSERT INTO moves (user_id) VALUES ($1)", _user);
        var leg = await AddRecordAsync(_user, "transfer");
        await RunAsync("UPDATE records SET storage_id = $2, move_id = $3 WHERE id = $1", leg, bank, move);
    }
}
