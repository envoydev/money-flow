using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0008Tests(EmptyTestDatabase test) : MigrationTest(test, 8)
{
    private long _user;
    private long _other;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await UpAsync();
        _user = await AddUserAsync();
        _other = await AddUserAsync("zz-other");
    }

    [Fact]
    public async Task Refuse_A_Second_Record_When_The_Cell_Has_One()
    {
        var cell = await AddCellAsync(_user);
        await AddAsync(cell);

        await RefusesAsync(UniqueViolation, () => AddAsync(cell));
    }

    [Fact]
    public async Task Refuse_A_Record_When_The_Cell_Is_Of_Another_User()
    {
        var cell = await AddCellAsync(_other);

        await RefusesAsync(UnknownReference, () => AddAsync(cell));
    }

    [Fact]
    public async Task Leave_The_Cell_When_Its_Record_Goes()
    {
        var record = await AddAsync(await AddCellAsync(_user));

        await RunAsync("DELETE FROM records WHERE id = $1", record);

        Assert.Equal("1", await CountAsync("unsettled_cells"));
    }

    [Fact]
    public async Task Keep_The_User_Of_A_Record_When_Its_Cell_Goes()
    {
        var cell = await AddCellAsync(_user);
        await AddAsync(cell);

        await RunAsync("DELETE FROM unsettled_cells WHERE id = $1", cell);

        Assert.Equal(
            $$"""[{"user_id":{{_user}},"unsettled_cell_id":null}]""",
            await RowsAsync("SELECT user_id, unsettled_cell_id FROM records")
        );
    }

    [Fact]
    public async Task Refuse_A_Cell_When_The_User_Has_It_Already()
    {
        await AddCellAsync(_user, "C3");

        await RefusesAsync(UniqueViolation, () => AddCellAsync(_user, "C3"));
    }

    [Fact]
    public async Task Refuse_The_Status_Of_A_Total_When_It_Is_Unknown() =>
        await RefusesAsync(CheckViolation, () =>
            RunAsync(
                """
                INSERT INTO sheet_totals (user_id, file, sheet, cell, status)
                VALUES ($1, 'ZZ-2026/ZZ-march.xlsx', 'ZZ-sheet', 'B9', 'ZZ-maybe')
                """,
                _user
            )
        );

    [Fact]
    public async Task Refuse_To_Go_Down_When_A_Record_Names_A_Cell()
    {
        await AddAsync(await AddCellAsync(_user));

        await RefusesAsync("P0001", DownAsync);
        Assert.Contains("unsettled_cells", await TablesAsync());
    }

    [Fact]
    public async Task Go_Down_And_Up_When_No_Record_Names_A_Cell()
    {
        await AddCellAsync(_user);

        await DownAsync();
        var tables = await TablesAsync();
        Assert.DoesNotContain("unsettled_cells", tables);
        Assert.DoesNotContain("sheet_totals", tables);
        await UpAsync();

        Assert.Contains("unsettled_cells", await TablesAsync());
    }

    private Task<long> AddCellAsync(long owner, string range = "B7") =>
        IdAsync(
            """
            INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question)
            VALUES ($1, 'ZZ-2026/ZZ-march.xlsx', 'ZZ-sheet', $2, 'ZZ-seen', 'ZZ-question')
            """,
            owner,
            range
        );

    private Task<long> AddAsync(long cell) =>
        IdAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                                 unsettled_cell_id)
            VALUES ($1, '2026-03-20', '2026-03-16', '2026-04-15', 100, 'UAH', 'spend', $2)
            """,
            _user,
            cell
        );
}
