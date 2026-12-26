using MoneyFlow.Server.Records;
using MoneyFlow.Server.SheetsImport;
using static MoneyFlow.Server.Tests.SheetsImport.SheetRows;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class MarkPlacerTests
{
    [Fact]
    public void Move_The_Mark_When_A_Row_Is_Added_Above() =>
        AssertPlaced("1>2", Place(Sheet(Coffee), [1], Sheet(Other, Coffee)));

    [Fact]
    public void Keep_The_Mark_When_The_Row_Did_Not_Change() =>
        AssertPlaced("2>2", Place(Sheet(Coffee, Coffee), [2], Sheet(Coffee, Coffee)));

    [Fact]
    public void Lose_The_Mark_When_Two_Moved_Rows_Have_Its_Values() =>
        AssertPlaced("lost 2", Place(Sheet(Other, Coffee, Coffee), [2], Sheet(Other, Other, Other, Coffee, Coffee)));

    [Fact]
    public void Lose_Both_Marks_When_They_Meet_On_One_Row() =>
        AssertPlaced("lost 1 lost 2", Place(Sheet(Bill, Bill), [1, 2], Sheet(Other, Other, Paid)));

    [Fact]
    public void Keep_The_Mark_When_An_Equal_Marked_Row_Leaves() =>
        AssertPlaced("1>1 lost 2", Place(Sheet(Coffee, Coffee), [1, 2], Sheet(Coffee, Other)));

    [Fact]
    public void Lose_The_Mark_When_A_Value_Of_The_Row_Changed()
    {
        SheetRecord[] changes =
        [
            Coffee with
            {
                AmountMinor = 1251,
            },
            Coffee with
            {
                Currency = "USD",
            },
            Coffee with
            {
                Text = "ZZ-tea",
            },
            Coffee with
            {
                Day = "2026-03-22",
            },
        ];

        Assert.All(changes, change => AssertPlaced("lost 1", Place(Sheet(Coffee), [1], Sheet(change))));
    }

    [Fact]
    public void Keep_The_Mark_When_The_Sheet_Says_The_Bill_Is_Paid()
    {
        AssertPlaced("1>1", Place(Sheet(Bill), [1], Sheet(Paid)));
        AssertPlaced("1>2", Place(Sheet(Bill), [1], Sheet(Other, Paid)));
    }

    [Fact]
    public void Keep_The_Mark_Only_On_Its_Day_When_The_Bill_Has_One()
    {
        var before = Sheet(Bill with { Day = "2026-03-21" });

        AssertPlaced("1>1", Place(before, [1], Sheet(Paid)));
        AssertPlaced("lost 1", Place(before, [1], Sheet(Paid with { Day = "2026-03-25" })));
    }

    [Fact]
    public void Keep_The_Mark_When_The_Planned_Bill_Gets_A_Day() =>
        AssertPlaced("1>1", Place(Sheet(Bill), [1], Sheet(Bill with { Day = "2026-03-21" })));

    [Fact]
    public void Keep_The_Mark_When_A_Rule_Made_The_Row_A_Transfer()
    {
        var turned = Coffee with { Direction = Direction.Transfer };

        AssertPlaced("1>1", Place(Sheet(Coffee), [1], Sheet(turned)));
        AssertPlaced("1>2", Place(Sheet(Coffee), [1], Sheet(Other, turned)));
        AssertPlaced("1>1", Place(Sheet(Coffee, Coffee), [1], Sheet(turned, Coffee)));
    }

    [Fact]
    public void Lose_The_Mark_When_A_Paid_Row_Has_The_Cell_And_An_Equal_Bill_Is_Below() =>
        AssertPlaced("lost 1", Place(Sheet(Bill), [1], Sheet(Paid, Bill)));

    [Fact]
    public void Give_No_Mark_To_A_Paid_Row_When_It_Was_There_Before()
    {
        var before = Sheet(Paid, Bill);

        AssertPlaced("2>3", Place(before, [2], Sheet(Other, Paid, Bill)));
        AssertPlaced("lost 2", Place(before, [2], Sheet(Other, Paid)));
    }

    [Fact]
    public void Lose_The_Mark_When_The_Row_Is_On_Another_Sheet() =>
        AssertPlaced("lost 1", Place(Sheet(Coffee), [1], Sheet(Other, Coffee with { Sheet = "ZZ-next" })));

    [Fact]
    public void Move_The_Mark_When_The_Text_Is_Cyrillic()
    {
        var row = Other with { Text = "ZZ-Їжа та кава" };

        AssertPlaced("1>2", Place(Sheet(row), [1], Sheet(Other, row)));
    }

    [Fact]
    public void Place_Nothing_When_Nothing_Is_Marked() => AssertPlaced("", Place(Sheet(Coffee), [], Sheet(Coffee)));

    [Fact]
    public void Name_The_Rows_As_Fresh_When_They_Stand_More_Often_Than_Before() =>
        Assert.Equal(
            ["row-1", "row-3"],
            MarkPlacer.Fresh(Sheet(Coffee, Bill), Sheet(Other, Coffee, Paid)).Select(record => record.ExtractId)
        );

    [Fact]
    public void Name_No_Row_As_Fresh_When_One_Only_Moved() =>
        Assert.Empty(MarkPlacer.Fresh(Sheet(Coffee, Other), Sheet(Other, Coffee)));

    private static PlacedMarks Place(
        IReadOnlyList<SheetRecord> before,
        int[] marks,
        IReadOnlyList<SheetRecord> after
    ) => MarkPlacer.Place([.. marks.Select(row => new MarkedRecord(row, before[row - 1]))], before, after);

    /// <summary>Compares the marks with a line such as `1>2 lost 3`; a mark that left its row counts as moved.</summary>
    private static void AssertPlaced(string expected, PlacedMarks placed)
    {
        var targets = placed
            .Targets.Select(one => (From: one.Key.Replace("row-", ""), To: one.Value.Replace("row-", "")))
            .OrderBy(one => one.From, StringComparer.Ordinal)
            .ToList();

        Assert.Equal(
            expected,
            string.Join(
                ' ',
                targets.Select(one => $"{one.From}>{one.To}").Concat(placed.Lost.Select(id => $"lost {id}"))
            )
        );
        Assert.Equal(targets.Count(one => one.From != one.To), placed.Moved);
    }
}
