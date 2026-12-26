using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class CellPlacerTests
{
    public static TheoryData<int[], int[], string, string> Cases =>
        new()
        {
            // The rows before, the rows now, what moved, what is displaced.
            { [5, 9], [5, 9], "", "" },
            { [5, 6], [6, 7], "5>B6 6>B7", "" },
            { [5, 9], [5, 10], "9>B10", "" },
            { [5, 9], [4, 8], "5>B4 9>B8", "" },
            { [9, 10], [10, 11], "9>B10 10>B11", "" },
            { [5], [5, 9], "", "" },
            { [5, 9], [9], "", "" },
            { [5, 6], [6, 12, 13], "", "6" },
            { [5, 9], [9, 12], "", "9" },
        };

    [Theory]
    [MemberData(nameof(Cases))]
    public void Follow_The_Cells_Only_When_Their_Order_Is_Clear(
        int[] before,
        int[] after,
        string moved,
        string displaced
    )
    {
        var placed = CellPlacer.Place([.. before.Select(Stored)], [.. after.Select(row => Cell(row))]);

        Assert.Equal(
            moved,
            string.Join(' ', placed.Moved.OrderBy(one => one.Key).Select(one => $"{one.Key}>{one.Value}"))
        );
        Assert.Equal(displaced, string.Join(' ', placed.Displaced));
    }

    [Fact]
    public void Displace_A_Cell_When_One_Of_Another_Kind_Has_Its_Address()
    {
        var placed = CellPlacer.Place([Stored(5)], [Cell(5) with { Seen = "ZZ-no date" }]);

        Assert.Empty(placed.Moved);
        Assert.Equal([5L], placed.Displaced);
    }

    [Fact]
    public void Follow_No_Cell_When_The_Other_One_Is_In_Another_Place()
    {
        var placed = CellPlacer.Place(
            [Stored(5)],
            [Cell(6) with { Sheet = "ZZ-two" }, Cell(6) with { File = "ZZ-april.xlsx" }, Cell(6) with { Range = "C6" }]
        );

        Assert.Empty(placed.Moved);
        Assert.Empty(placed.Displaced);
    }

    private static UnreadCell Cell(int row) => new("ZZ-march.xlsx", "ZZ-sheet", $"B{row}", "ZZ-text");

    private static StoredCell Stored(int row) => new(row, Cell(row));
}
