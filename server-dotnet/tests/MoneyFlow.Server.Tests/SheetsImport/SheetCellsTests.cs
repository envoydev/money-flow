using System.Text.Json.Nodes;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class SheetCellsTests(TestDatabase test) : ImportTest(test)
{
    [Fact]
    public async Task Save_Every_Total_And_Cell_When_The_Sheets_Are_New()
    {
        var counts = await LoadAsync(WithSecondCell());

        Assert.Equal((2, 1), (counts.Cells.ToSettle, counts.TotalsFailing));
        Assert.Equal(
            [
                "ZZ-2026/ZZ-march.xlsx B30 pass",
                "ZZ-2026/ZZ-april.xlsx D20 fail",
                "ZZ-2026/ZZ-april.xlsx E20 unverifiable",
            ],
            await NamesAsync("SELECT file || ' ' || cell || ' ' || status AS name FROM sheet_totals ORDER BY cell")
        );
        Assert.Equal(
            ["H10 ZZ-question 2026-03-16 2026-04-15", "H9 not a number, so no record was made 2026-03-16 2026-04-15"],
            await NamesAsync(
                """
                SELECT cell_range || ' ' || question || ' ' || period_start || ' ' || period_end AS name
                  FROM unsettled_cells ORDER BY cell_range
                """
            )
        );
    }

    [Fact]
    public async Task Take_The_Period_Of_Most_Records_When_A_Workbook_Has_Two()
    {
        const string May = """{"period_start":"2026-04-16","period_end":"2026-05-15"}""";
        var fixture = new ExtractionFixture();
        fixture.Records.Add(InFileB("ccccccccccccccc1", May));
        await LoadAsync(fixture);
        Assert.Equal("2026-03-16", await PeriodAsync());
        fixture.Records.Add(InFileB("ccccccccccccccc2", May));

        await LoadAsync(fixture);

        Assert.Equal("2026-04-16", await PeriodAsync());

        async Task<string> PeriodAsync() =>
            Assert.Single(await NamesAsync("SELECT period_start::text AS name FROM unsettled_cells"));
    }

    [Fact]
    public async Task Keep_A_Dismissed_Cell_When_The_Sheets_Come_Again()
    {
        await LoadAsync(WithSecondCell());
        var first = (await CellsAsync())[0];
        await DismissAsync(first.Id);

        Assert.Equal(new CellCounts(1, 0, 0), (await LoadAsync(WithSecondCell())).Cells);
        Assert.Equal(first with { Dismissed = true }, (await CellsAsync())[0]);
    }

    [Fact]
    public async Task Drop_An_Open_Cell_But_Keep_A_Settled_One_When_The_Sheets_Lost_Both()
    {
        await LoadAsync(WithSecondCell());
        await DismissAsync((await CellsAsync())[0].Id);
        var fixture = new ExtractionFixture();
        fixture.Unknowns.RemoveAt(2);

        Assert.Equal(new CellCounts(0, 1, 0), (await LoadAsync(fixture)).Cells);
        Assert.Equal("H10", Assert.Single(await CellsAsync()).Range);
    }

    [Fact]
    public async Task Move_A_Dismissed_Cell_When_Its_Row_Moves()
    {
        await LoadAsync(WithCells("H5", "H6"));
        var cells = await CellsAsync();
        await DismissAsync(cells[1].Id);

        Assert.Equal(new CellCounts(1, 0, 0), (await LoadAsync(WithCells("H6", "H7"))).Cells);
        Assert.Equal([new Cell(cells[0].Id, "H6", false), new Cell(cells[1].Id, "H7", true)], await CellsAsync());
    }

    [Fact]
    public async Task Open_A_Settled_Cell_Again_When_Its_Place_Is_Not_Clear()
    {
        await LoadAsync(WithSecondCell());
        var added = await AddForDismissableCellAsync();
        var fixture = WithSecondCell();
        fixture.Unknowns[^1]["seen"] = "ZZ-another kind";

        Assert.Equal(new CellCounts(2, 0, 1), (await LoadAsync(fixture)).Cells);
        Assert.Equal(
            ["4200 -"],
            await NamesAsync(
                $"""
                SELECT amount_minor || ' ' || coalesce(unsettled_cell_id::text, '-') AS name
                  FROM records WHERE id = {added}
                """
            )
        );
    }

    [Fact]
    public async Task Name_A_Record_Once_When_The_Sheet_Can_Now_Read_Its_Cell()
    {
        await LoadAsync(WithSecondCell());
        var added = await AddForDismissableCellAsync();
        var fixture = new ExtractionFixture();
        fixture.Records.Add(NewRow("42", "2026-03-20"));

        Assert.Equal([new DoubledRecord(added, "G10:I10")], (await LoadAsync(fixture)).Doubled);
        Assert.Equal(1, await CountAsync($"records WHERE id = {added} AND amount_minor = 4200 AND label = 'ZZ-app'"));
        Assert.Empty((await LoadAsync(fixture)).Doubled);
    }

    [Fact]
    public async Task Name_A_Purchase_From_The_Bank_Once_When_It_Is_New_In_The_Sheet()
    {
        await LoadAsync();
        var added = await AddAppSpendAsync("zz-1");
        Assert.Empty((await LoadAsync()).Doubled);
        var fixture = new ExtractionFixture();
        fixture.Records.Add(NewRow("42.5", "2026-03-19"));

        Assert.Equal([new DoubledRecord(added, "G10:I10")], (await LoadAsync(fixture)).Doubled);
        Assert.Empty((await LoadAsync(fixture)).Doubled);
    }

    private static ExtractionFixture WithSecondCell()
    {
        var fixture = new ExtractionFixture();
        fixture.Unknowns.Add(Unread("H10"));

        return fixture;
    }

    private static ExtractionFixture WithCells(params string[] ranges)
    {
        var fixture = new ExtractionFixture();
        fixture.Unknowns.Clear();
        fixture.Unknowns.AddRange(ranges.Select(Unread));

        return fixture;
    }

    private static JsonObject Unread(string range) =>
        ExtractionFixture.Change(ExtractionFixture.AnUnread(range), """{"seen":"ZZ-seen","unclear":"ZZ-question"}""");

    private static JsonObject NewRow(string amount, string day)
    {
        var record = InFileB("ccccccccccccccc1", $$"""{"amount":"{{amount}}","date":"{{day}}"}""");
        record["source"] = At("G10:I10");

        return record;
    }

    private static JsonObject InFileB(string id, string changes)
    {
        var record = ExtractionFixture.ARecord(changes);
        record["id"] = id;
        record["source"] = At($"B{id[^1]}0");

        return record;
    }

    /// <summary>Adds a record of 42.00 for the cell H10, as the app does.</summary>
    private async Task<long> AddForDismissableCellAsync()
    {
        var added = await AddAppSpendAsync();
        await Database.ExecuteAsync(
            """
            UPDATE records SET unsettled_cell_id = (SELECT id FROM unsettled_cells WHERE cell_range = 'H10')
             WHERE id = $1
            """,
            added
        );

        return added;
    }

    private Task<int> DismissAsync(long id) =>
        Database.ExecuteAsync("UPDATE unsettled_cells SET dismissed_at = now() WHERE id = $1", id);

    private Task<IReadOnlyList<Cell>> CellsAsync() =>
        Database.QueryAsync(
            """
            SELECT id, cell_range, dismissed_at IS NOT NULL AS dismissed
              FROM unsettled_cells ORDER BY cell_range
            """,
            row => new Cell(row.Number("id"), row.Text("cell_range"), row.Flag("dismissed"))
        );

    private sealed record Cell(long Id, string Range, bool Dismissed);
}
