using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0022Tests(EmptyTestDatabase test) : MigrationTest(test, 22)
{
    private static readonly string[] Named = ["bank", "guess", "chosen"];

    private long _user;
    private long _bank;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
        _bank = await AddStorageAsync(_user);
    }

    [Fact]
    public async Task Say_Nothing_When_The_Record_Was_There_Before()
    {
        await AddSpendAsync(_bank);

        await UpAsync();

        Assert.Equal(
            $$"""[{"storage_id":{{_bank}},"storage_basis":null}]""",
            await RowsAsync("SELECT storage_id, storage_basis FROM records")
        );
    }

    [Fact]
    public async Task Refuse_A_Basis_When_It_Does_Not_Fit_The_Account()
    {
        await UpAsync();
        var paid = await AddSpendAsync(_bank);
        var unpaid = await AddSpendAsync(null);

        foreach (var basis in Named)
        {
            await RefusesAsync(CheckViolation, () => SetBasisAsync(unpaid, basis));
            await SetBasisAsync(paid, basis);
        }

        await RefusesAsync(CheckViolation, () => SetBasisAsync(paid, "cleared"));
        await SetBasisAsync(unpaid, "cleared");
        await RefusesAsync(CheckViolation, () => SetBasisAsync(paid, "other"));
    }

    [Fact]
    public async Task Refuse_A_Bank_Key_When_Another_Account_Of_The_User_Has_It()
    {
        await UpAsync();
        await SetKeyAsync(_bank);
        var second = await AddStorageAsync(_user, "ZZ-other");

        await RefusesAsync(UniqueViolation, () => SetKeyAsync(second));
        await SetKeyAsync(await AddStorageAsync(await AddUserAsync("zz-bob")));
    }

    [Fact]
    public async Task Take_The_Filled_In_Accounts_Away_When_It_Goes_Down()
    {
        await UpAsync();
        var own = await AddSpendAsync(_bank);
        foreach (var basis in Named)
        {
            await SetBasisAsync(await AddSpendAsync(_bank), basis);
        }

        await DownAsync();
        Assert.Equal($$"""[{"id":{{own}}}]""", await RowsAsync("SELECT id FROM records WHERE storage_id IS NOT NULL"));
        Assert.Equal("4", await CountAsync("records"));
        await UpAsync();

        Assert.Equal("""[{"storage_basis":null}]""", await RowsAsync("SELECT DISTINCT storage_basis FROM records"));
    }

    private async Task<long> AddSpendAsync(long? storage)
    {
        var id = await AddRecordAsync(_user);
        await RunAsync("UPDATE records SET storage_id = $2 WHERE id = $1", id, storage);

        return id;
    }

    private Task<int> SetBasisAsync(long record, string basis) =>
        RunAsync("UPDATE records SET storage_basis = $2 WHERE id = $1", record, basis);

    private Task<int> SetKeyAsync(long storage) =>
        RunAsync("UPDATE storages SET bank_key = 'zz-card' WHERE id = $1", storage);
}
