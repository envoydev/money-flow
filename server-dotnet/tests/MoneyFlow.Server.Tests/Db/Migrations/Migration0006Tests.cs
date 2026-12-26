using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0006Tests(EmptyTestDatabase test) : MigrationTest(test, 6)
{
    private const string Cells = "source_cells";

    private long _file;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await UpAsync();
        _file = await IdAsync(
            "INSERT INTO source_files (path, sha256, layout_group) VALUES ('ZZ-2026/ZZ-march.xlsx', 'ZZ-hash', 'L05')"
        );
    }

    [Fact]
    public async Task Take_Two_Items_Of_One_Cell_When_They_Are_Not_The_Same()
    {
        await AddCellAsync("ZZ-item-1", 1);
        await AddCellAsync("ZZ-item-2", 2);

        await RefusesAsync(UniqueViolation, () => AddCellAsync("ZZ-item-2-again", 2));
        Assert.Equal("2", await CountAsync(Cells));
    }

    [Fact]
    public async Task Give_The_Item_0_When_A_Cell_Has_None()
    {
        await AddWholeCellAsync("ZZ-whole");

        Assert.Equal("""[{"item":0}]""", await RowsAsync("SELECT item FROM source_cells"));
        await RefusesAsync(UniqueViolation, () => AddWholeCellAsync("ZZ-whole-again"));
    }

    [Fact]
    public async Task Refuse_An_Item_When_It_Is_Negative() =>
        await RefusesAsync(CheckViolation, () => AddCellAsync("ZZ-negative", -1));

    [Fact]
    public async Task Keep_Whole_Cells_When_It_Goes_Down_And_Up()
    {
        await AddWholeCellAsync("ZZ-whole");

        await DownAsync();
        Assert.DoesNotContain("item", await ColumnsAsync(Cells));
        Assert.Equal("1", await CountAsync(Cells));
        await UpAsync();

        Assert.Contains("item", await ColumnsAsync(Cells));
    }

    [Fact]
    public async Task Refuse_To_Go_Down_When_One_Cell_Has_Two_Items()
    {
        await AddCellAsync("ZZ-item-1", 1);
        await AddCellAsync("ZZ-item-2", 2);

        await RefusesAsync(UniqueViolation, DownAsync);
        Assert.Equal("2", await CountAsync(Cells));
        Assert.Contains("item", await ColumnsAsync(Cells));
    }

    private Task<long> AddWholeCellAsync(string extractId) =>
        IdAsync(
            """
            INSERT INTO source_cells (source_file_id, sheet, cell_range, extract_id, kind)
            VALUES ($1, 'ZZ-sheet', 'G2:I2', $2, 'record')
            """,
            _file,
            extractId
        );

    private Task<long> AddCellAsync(string extractId, long item) =>
        IdAsync(
            """
            INSERT INTO source_cells (source_file_id, sheet, cell_range, item, extract_id, kind)
            VALUES ($1, 'ZZ-sheet', 'G2:I2', $2, $3, 'record')
            """,
            _file,
            item,
            extractId
        );
}
