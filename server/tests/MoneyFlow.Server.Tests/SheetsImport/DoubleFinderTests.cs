using MoneyFlow.Server.Records;
using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class DoubleFinderTests
{
    private static readonly BankRecord Payment = new(9, "2026-03-20", 10_040, "UAH", Direction.Spend);
    private static readonly SheetRecord Row = Record("B5:D5") with { AmountMinor = 10_000 };

    [Theory]
    [InlineData("C5", "B5:D5")]
    [InlineData("C5", "C5")]
    [InlineData("B5:D5", "B5:D5")]
    [InlineData("A5:B5", "B5:D5")]
    [InlineData("AA5", "Z5:AB5")]
    public void Find_The_Record_When_Its_Range_Meets_The_Cell(string cell, string range) =>
        Assert.Equal([new DoubledRecord(7, range)], ByAddress(cell, range));

    [Theory]
    [InlineData("A5", "B5:D5")]
    [InlineData("C5", "B6:D6")]
    [InlineData("Z1", "AA1:AB1")]
    [InlineData("C5", "ZZ-none")]
    public void Find_Nothing_When_The_Range_Is_Elsewhere(string cell, string range) =>
        Assert.Empty(ByAddress(cell, range));

    [Fact]
    public void Take_No_Neighbour_When_A_New_Row_Pushed_It_Onto_The_Cell()
    {
        var fresh = MarkPlacer.Fresh([Record("B4:D4")], [Record("B4:D4") with { Text = "ZZ-new" }, Record("B5:D5")]);

        Assert.Empty(DoubleFinder.InCells([Added("C5")], ([Unread("C5")], [Unread("C5")]), fresh));
    }

    [Fact]
    public void Find_The_Cell_By_Its_Amount_When_It_Was_Read_One_Row_Lower()
    {
        var lower = Record("B6:D6") with { AmountMinor = 4500 };
        DoubledRecord[] found = [new(7, "B6:D6")];

        Assert.Equal(found, DoubleFinder.InCells([Added("C5")], ([Unread("C5")], []), [lower]));
        Assert.Equal(
            found,
            DoubleFinder.InCells([Added("C5")], ([Unread("C4"), Unread("C5")], [Unread("C5")]), [lower])
        );
    }

    [Fact]
    public void Leave_An_Equal_Amount_Alone_When_Every_Cell_Is_Still_Unread() =>
        Assert.Empty(
            DoubleFinder.InCells(
                [Added("C5")],
                ([Unread("C5")], [Unread("C5")]),
                [Record("B9:D9") with { AmountMinor = 4500 }]
            )
        );

    [Fact]
    public void Leave_A_Record_Alone_When_Another_Value_Differs()
    {
        var equal = Record("B9:D9") with { AmountMinor = 4500 };
        SheetRecord[] others =
        [
            equal with
            {
                AmountMinor = 4501,
            },
            equal with
            {
                Currency = "USD",
            },
            equal with
            {
                Sheet = "ZZ-next",
            },
            equal with
            {
                File = "ZZ-april.xlsx",
            },
            Record("B5:D5") with
            {
                Sheet = "ZZ-next",
            },
        ];

        Assert.All(others, other => Assert.Empty(DoubleFinder.InCells([Added("C5")], ([Unread("C5")], []), [other])));
    }

    [Fact]
    public void Name_A_Record_Once_By_Its_Address_When_Two_Rows_Fit() =>
        Assert.Equal(
            [new DoubledRecord(7, "B5:D5")],
            DoubleFinder.InCells(
                [Added("C5")],
                ([Unread("C5")], []),
                [Record("B9:D9") with { AmountMinor = 4500 }, Record("B5:D5")]
            )
        );

    [Fact]
    public void Find_Nothing_When_The_User_Added_No_Record() =>
        Assert.Empty(DoubleFinder.InCells([], ([Unread("C5")], []), [Record("B5:D5")]));

    [Theory]
    [InlineData("2026-03-20")]
    [InlineData("2026-03-19")]
    [InlineData("2026-03-18")]
    public void Find_A_Payment_When_The_Sheet_Rounded_It_Up_To_Two_Days_Before(string day) =>
        Assert.Equal([new DoubledRecord(9, "B5:D5")], DoubleFinder.FromBank([Payment], [Row with { Day = day }]));

    [Theory]
    [InlineData(10_100)]
    [InlineData(9_900)]
    public void Find_A_Payment_When_The_Sheet_Is_One_Whole_Unit_Away(long amount) =>
        Assert.Single(DoubleFinder.FromBank([Payment with { AmountMinor = amount }], [Row]));

    [Fact]
    public void Find_No_Payment_When_A_Value_Is_Too_Far()
    {
        SheetRecord[] others =
        [
            Row with
            {
                Day = "2026-03-17",
            },
            Row with
            {
                Day = "2026-03-21",
            },
            Row with
            {
                AmountMinor = 9_939,
            },
            Row with
            {
                Currency = "USD",
            },
            Row with
            {
                Direction = Direction.Income,
            },
        ];

        Assert.All(others, other => Assert.Empty(DoubleFinder.FromBank([Payment], [other])));
    }

    [Fact]
    public void Find_An_Income_With_No_Day_When_Its_Period_Holds_The_Payment()
    {
        var income = Row with { Direction = Direction.Income, Day = null };
        var payment = Payment with { Direction = Direction.Income };

        Assert.Equal([new DoubledRecord(9, "B5:D5")], DoubleFinder.FromBank([payment], [income]));
        Assert.Empty(DoubleFinder.FromBank([payment with { Day = "2026-04-16" }], [income]));
    }

    [Fact]
    public void Find_No_Payment_When_The_Sheet_Record_Was_There_Before() =>
        Assert.Empty(DoubleFinder.FromBank([Payment], MarkPlacer.Fresh([Row], [Row])));

    /// <summary>While the cell is still unread, only the address can tell.</summary>
    private static IReadOnlyList<DoubledRecord> ByAddress(string cell, string range) =>
        DoubleFinder.InCells([Added(cell)], ([Unread(cell)], [Unread(cell)]), [Record(range)]);

    private static UnreadCell Unread(string range) => new("ZZ-march.xlsx", "ZZ-sheet", range, "text in an amount cell");

    private static CellRecord Added(string range) => new(7, Unread(range), 4500, "UAH");

    private static SheetRecord Record(string range) =>
        SheetRows.Other with
        {
            ExtractId = $"at-{range}",
            Range = range,
        };
}
