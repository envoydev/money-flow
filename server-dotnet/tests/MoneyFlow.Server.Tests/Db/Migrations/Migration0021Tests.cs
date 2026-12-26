using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0021Tests(EmptyTestDatabase test) : MigrationTest(test, 21)
{
    private const string NoSaving = """[{"saving_id":null}]""";
    private const string Savings = "SELECT saving_id FROM records";

    private long _alice;
    private long _bob;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _alice = await AddUserAsync("zz-alice");
        _bob = await AddUserAsync("zz-bob");
    }

    [Fact]
    public async Task Name_No_Saving_When_The_Record_Was_There_Before()
    {
        await AddRecordAsync(_alice);

        await UpAsync();

        Assert.Equal(NoSaving, await RowsAsync(Savings));
    }

    [Fact]
    public async Task Refuse_A_Saving_When_The_Record_Is_No_Spend_Or_Has_An_Account()
    {
        await UpAsync();
        var saving = await AddSavingAsync(_alice);
        var spend = await AddRecordAsync(_alice);
        var bank = await AddStorageAsync(_alice);

        foreach (var direction in new[] { "income", "planned", "transfer", "carry_over" })
        {
            var record = await AddRecordAsync(_alice, direction);
            await RefusesAsync(CheckViolation, () => PayFromAsync(record, saving));
        }

        await PayFromAsync(spend, saving);
        await RefusesAsync(CheckViolation, () =>
            RunAsync("UPDATE records SET storage_id = $2 WHERE id = $1", spend, bank)
        );
    }

    [Fact]
    public async Task Refuse_A_Saving_When_It_Is_Of_Another_User_And_Its_Delete_When_It_Paid()
    {
        await UpAsync();
        var spend = await AddRecordAsync(_alice);
        var own = await AddSavingAsync(_alice);
        var bobs = await AddSavingAsync(_bob);

        await RefusesAsync(UnknownReference, () => PayFromAsync(spend, bobs));
        await PayFromAsync(spend, own);
        await RefusesAsync(
            StillUsed,
            () => RunAsync("DELETE FROM categories WHERE id = $1", own),
            "records_saving_fkey"
        );
    }

    [Fact]
    public async Task Keep_The_Records_When_It_Goes_Down_And_Up()
    {
        await UpAsync();
        await PayFromAsync(await AddRecordAsync(_alice), await AddSavingAsync(_alice));

        await DownAsync();
        Assert.Equal("1", await CountAsync("records"));
        Assert.DoesNotContain("saving_id", await ColumnsAsync("records"));
        await UpAsync();

        Assert.Equal(NoSaving, await RowsAsync(Savings));
    }

    private Task<long> AddSavingAsync(long owner) =>
        IdAsync("INSERT INTO categories (user_id, name) VALUES ($1, 'savings:ZZ')", owner);

    private Task<int> PayFromAsync(long record, long saving) =>
        RunAsync("UPDATE records SET saving_id = $2 WHERE id = $1", record, saving);
}
