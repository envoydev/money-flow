using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0007Tests(EmptyTestDatabase test) : MigrationTest(test, 7)
{
    private long _user;
    private long _file;
    private int _cells;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
        _file = await IdAsync(
            "INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-2026/ZZ-november.xlsx', 'ZZ-hash', 'L05')"
        );
    }

    [Fact]
    public async Task Move_A_Typed_Record_When_An_Imported_Period_Holds_Its_Day()
    {
        await ImportAsync("2026-11-20", "2026-11-16", "2026-12-15");
        var typed = await TypeAsync("2026-12-07");

        await UpAsync();

        Assert.Equal("2026-11-16 2026-12-15", await PeriodOfAsync(typed));
    }

    [Fact]
    public async Task Compute_The_Period_When_No_Imported_One_Holds_The_Day()
    {
        await ImportAsync("2026-11-20", "2026-11-16", "2026-12-15");
        var typed = await TypeAsync("2027-02-03");

        await UpAsync();

        Assert.Equal("2027-01-16 2027-02-15", await PeriodOfAsync(typed));
    }

    [Fact]
    public async Task Keep_The_Sheet_Period_When_A_Record_Is_Imported()
    {
        var late = await ImportAsync("2026-11-29", "2026-10-16", "2026-11-15");

        await UpAsync();

        Assert.Equal("2026-10-16 2026-11-15", await PeriodOfAsync(late));
    }

    [Fact]
    public async Task Cut_A_Computed_Period_When_It_Meets_An_Imported_One()
    {
        await ImportAsync("2026-12-20", "2026-12-16", "2027-01-15");
        await ImportAsync("2027-03-20", "2027-03-16", "2027-04-15");
        await UpAsync();
        await RunAsync("UPDATE users SET period_start_day = 1 WHERE id = $1", _user);

        Assert.Equal("2027-01-16 2027-01-31", await PeriodForAsync("2027-01-20"));
        Assert.Equal("2027-03-01 2027-03-15", await PeriodForAsync("2027-03-05"));
        Assert.Equal("2027-02-01 2027-02-28", await PeriodForAsync("2027-02-10"));
    }

    [Fact]
    public async Task Take_The_Latest_Start_When_Two_Imported_Periods_Hold_The_Day()
    {
        await ImportAsync("2026-12-02", "2026-12-01", "2026-12-31");
        await ImportAsync("2026-12-19", "2026-12-18", "2026-12-25");
        await UpAsync();

        Assert.Equal("2026-12-18 2026-12-25", await PeriodForAsync("2026-12-20"));
    }

    [Fact]
    public async Task Refuse_A_Start_Day_When_It_Is_Past_28()
    {
        await UpAsync();

        await RefusesAsync(CheckViolation, () =>
            RunAsync("UPDATE users SET period_start_day = 29 WHERE id = $1", _user)
        );
    }

    [Fact]
    public async Task Give_Typed_Records_One_Day_When_It_Goes_Down()
    {
        await ImportAsync("2026-11-20", "2026-11-16", "2026-12-15");
        var typed = await TypeAsync("2026-12-07");
        await UpAsync();

        await DownAsync();
        Assert.Equal("2026-12-07 2026-12-07", await PeriodOfAsync(typed));
        Assert.DoesNotContain("period_start_day", await ColumnsAsync("users"));
        Assert.DoesNotContain("user_classified_at", await ColumnsAsync("records"));

        await UpAsync();
        Assert.Equal("2026-11-16 2026-12-15", await PeriodOfAsync(typed));
        Assert.Contains("user_classified_at", await ColumnsAsync("records"));
    }

    private async Task<long> ImportAsync(string day, string start, string end)
    {
        _cells++;
        var cell = await IdAsync(
            """
            INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
            VALUES ($1, 'ZZ-sheet', $2, $3, 'record')
            """,
            _file,
            $"B{_cells}",
            $"ZZ-extract-{_cells}"
        );

        return await IdAsync(
            """
            INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end, amount_minor,
                                 currency, direction)
            VALUES ($1, $2, $3, $4, $5, 100, 'UAH', 'spend')
            """,
            _user,
            cell,
            day,
            start,
            end
        );
    }

    private Task<long> TypeAsync(string day) =>
        IdAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
            VALUES ($1, $2, $2, $2, 100, 'UAH', 'spend')
            """,
            _user,
            day
        );

    private Task<string> PeriodOfAsync(long id) =>
        TextAsync("SELECT period_start || ' ' || period_end FROM records WHERE id = $1", id);

    private Task<string> PeriodForAsync(string day) =>
        TextAsync("SELECT period_start || ' ' || period_end FROM period_for($1, $2)", _user, day);
}
