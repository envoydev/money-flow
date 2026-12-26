using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0004Tests(EmptyTestDatabase test) : MigrationTest(test, 4)
{
    private static readonly string[] NewTables = ["moves", "storage_openings", "storages"];

    private long _alice;
    private long _bob;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await UpAsync();
        _alice = await AddUserAsync("alice");
        _bob = await AddUserAsync("bob");
    }

    [Fact]
    public async Task Link_A_Record_When_The_Storage_Is_Of_The_Same_User()
    {
        await AddAsync("spend", await AddStorageAsync(_alice));

        Assert.Equal("1", await CountAsync("records"));
    }

    [Fact]
    public async Task Refuse_A_Record_When_The_Storage_Is_Of_Another_User()
    {
        var bobs = await AddStorageAsync(_bob);

        await RefusesAsync(UnknownReference, () => AddAsync("spend", bobs), "records_storage_fkey");
    }

    [Fact]
    public async Task Refuse_A_Storage_When_The_Record_Is_Planned()
    {
        var bank = await AddStorageAsync(_alice);

        await RefusesAsync(CheckViolation, () => AddAsync("planned", bank), "records_storage_direction_check");
    }

    [Fact]
    public async Task Refuse_A_Move_When_The_Record_Is_No_Transfer()
    {
        var bank = await AddStorageAsync(_alice);
        var move = await AddMoveAsync();

        await RefusesAsync(CheckViolation, () => AddAsync("spend", bank, move), "records_move_check");
    }

    [Fact]
    public async Task Refuse_A_Name_When_The_Same_User_Has_It()
    {
        await AddStorageAsync(_alice, "ZZ-vault");

        await RefusesAsync(UniqueViolation, () => AddStorageAsync(_alice, "ZZ-vault"));
        Assert.True(await AddStorageAsync(_bob, "ZZ-vault") > 0);
    }

    [Fact]
    public async Task Delete_Both_Legs_When_Their_Move_Is_Deleted()
    {
        var move = await AddMoveAsync();
        await AddAsync("transfer", await AddStorageAsync(_alice), move, -100);
        await AddAsync("transfer", await AddStorageAsync(_alice, "ZZ-vault"), move);

        await RunAsync("DELETE FROM moves WHERE id = $1", move);

        Assert.Equal("0", await CountAsync("records"));
    }

    [Fact]
    public async Task Refuse_To_Delete_A_Storage_When_A_Record_Names_It()
    {
        var bank = await AddStorageAsync(_alice);
        await AddAsync("income", bank);

        await RefusesAsync(
            StillUsed,
            () => RunAsync("DELETE FROM storages WHERE id = $1", bank),
            "records_storage_fkey"
        );
    }

    [Fact]
    public async Task Delete_The_Openings_When_Their_Storage_Is_Deleted()
    {
        var bank = await AddStorageAsync(_alice);
        await RunAsync(
            "INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES ($1, $2, 'UAH', 500)",
            _alice,
            bank
        );

        await RunAsync("DELETE FROM storages WHERE id = $1", bank);

        Assert.Equal("0", await CountAsync("storage_openings"));
    }

    [Fact]
    public async Task Keep_The_Older_Rows_When_It_Goes_Down_And_Up()
    {
        await AddAsync("spend");
        await DownAsync();
        Assert.DoesNotContain("storages", await TablesAsync());
        Assert.Equal("1 2", $"{await CountAsync("records")} {await CountAsync("users")}");

        await UpAsync();

        Assert.Empty(NewTables.Except(await TablesAsync()));
        Assert.Equal("1", await CountAsync("records"));
    }

    private Task<long> AddMoveAsync() => IdAsync("INSERT INTO moves (user_id) VALUES ($1)", _alice);

    private Task<long> AddAsync(string direction, long? storageId = null, long? moveId = null, long amount = 100) =>
        IdAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                                 storage_id, move_id)
            VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', $2, 'UAH', $3, $4, $5)
            """,
            _alice,
            amount,
            direction,
            storageId,
            moveId
        );
}
