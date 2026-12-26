using MoneyFlow.Server.Bills;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class KeptMarksTests(TestDatabase test) : ImportTest(test)
{
    private const string Coffee = """{"label":"ZZ-coffee","amount":"12.5"}""";
    private const string Rent = """{"label":"ZZ-rent","amount":"500","direction":"planned","date":null}""";
    private const string Water = """{"label":"ZZ-water","amount":"80","direction":"planned","date":null}""";

    [Fact]
    public async Task Keep_The_Category_And_Labels_When_The_Sheets_Come_Again()
    {
        await LoadAsync();
        await ClassifyAsync((await RecordOfAsync(First)).Id, "ZZ-mine", "ZZ-label");

        var counts = await LoadAsync();

        Assert.Equal((1, 0), (counts.ClassificationsKept, counts.ClassificationsLost));
        var kept = await RecordOfAsync(First);
        Assert.Equal(("ZZ-mine", "ZZ-label", true), (kept.Category, kept.Labels, kept.Classified));
    }

    [Fact]
    public async Task Leave_A_Record_Out_Of_The_Totals_When_The_Sheet_Does_Not_Count_It()
    {
        await LoadAsync(WithFirst("""{"tags":["ZZ-daily","not_counted"]}"""));

        Assert.False((await RecordOfAsync(First)).Counted);
        Assert.True((await RecordOfAsync(Second)).Counted);
    }

    [Fact]
    public async Task Keep_The_Counted_Mark_When_The_User_Set_It_Either_Way()
    {
        var fixture = WithFirst("""{"tags":["not_counted"]}""");
        await LoadAsync(fixture);
        await MarkAsync(First, "counted = TRUE");
        await MarkAsync(Second, "counted = FALSE");

        await LoadAsync(fixture);

        Assert.True((await RecordOfAsync(First)).Counted);
        Assert.False((await RecordOfAsync(Second)).Counted);
    }

    [Fact]
    public async Task Keep_The_Mark_When_Money_Came_Back()
    {
        await LoadAsync();
        await MarkAsync(First, "counted = FALSE, came_back = TRUE");
        var before = await RecordOfAsync(First);

        await LoadAsync();

        var kept = await RecordOfAsync(First);
        Assert.NotEqual(before.Id, kept.Id);
        Assert.Equal((false, true), (kept.Counted, kept.CameBack));
    }

    [Fact]
    public async Task Count_A_Mark_As_Lost_When_Its_Record_Left_The_Sheets()
    {
        await LoadAsync();
        var record = await RecordOfAsync(First);
        await ClassifyAsync(record.Id, "ZZ-mine");
        var fixture = new ExtractionFixture();
        fixture.Records.RemoveAt(0);

        var counts = await LoadAsync(fixture);

        Assert.Equal((0, 1), (counts.ClassificationsKept, counts.ClassificationsLost));
        Assert.Equal([record.Id], counts.LostMarks);
    }

    [Fact]
    public async Task Keep_A_Paid_Bill_Only_While_The_Sheet_Plans_It()
    {
        var fixture = WithFirst("""{"direction":"planned"}""");
        await LoadAsync(fixture);
        var bank = await AddStorageAsync("ZZ-bank");
        await PayAsync((await RecordOfAsync(First)).Id, new Payment("2026-03-21", bank, null));

        var counts = await LoadAsync(fixture);

        Assert.Equal(1, counts.PaidBillsKept);
        Assert.Empty(counts.LostMarks);
        var paid = await RecordOfAsync(First);
        Assert.Equal(("spend", "2026-03-21", "ZZ-bank"), paid.Payment);

        counts = await LoadAsync(WithFirst("""{"direction":"spend"}"""));

        var spent = await RecordOfAsync(First);
        Assert.Equal(0, counts.PaidBillsKept);
        Assert.Empty(counts.LostMarks);
        Assert.Equal([new SpentBill(paid.Id, spent.Id)], counts.BillsPaidInSheet);
        Assert.Equal(("spend", null, null), spent.Payment);
    }

    [Fact]
    public async Task Report_No_Paid_Bill_When_The_User_Only_Labelled_It()
    {
        await LoadAsync(WithFirst("""{"direction":"planned"}"""));
        await ClassifyAsync((await RecordOfAsync(First)).Id, "ZZ-mine");

        var counts = await LoadAsync(WithFirst("""{"direction":"spend"}"""));

        Assert.Equal(1, counts.ClassificationsKept);
        Assert.Empty(counts.BillsPaidInSheet);
    }

    [Fact]
    public async Task Move_Every_Mark_When_A_Row_Is_Added_Above()
    {
        await LoadAsync(Rows(Coffee, Rent, Water));
        await ClassifyAsync((await RowAsync(1)).Id, "ZZ-mine", "ZZ-own");
        await PayAsync((await RowAsync(2)).Id, new Payment("2026-03-21", null, null));
        await ClassifyAsync((await RowAsync(3)).Id, "ZZ-mine", "ZZ-own");
        await PayAsync((await RowAsync(3)).Id, new Payment("2026-03-22", null, null));

        var counts = await LoadAsync(Rows("""{"label":"ZZ-new","amount":"7"}""", Coffee, Rent, Water));

        Assert.Equal(
            (3, 2, 0, 2),
            (counts.MarksMoved, counts.ClassificationsKept, counts.ClassificationsLost, counts.PaidBillsKept)
        );
        Assert.Empty(counts.LostMarks);
        Assert.Empty(counts.BillsPaidInSheet);
        Assert.Equal("ZZ-food ZZ-daily False -", Text(await RowAsync(1)));
        Assert.Equal("ZZ-mine ZZ-own True -", Text(await RowAsync(2)));
        Assert.Equal("ZZ-food ZZ-daily False 2026-03-21", Text(await RowAsync(3)));
        Assert.Equal("ZZ-mine ZZ-own True 2026-03-22", Text(await RowAsync(4)));
    }

    private static string Text(ImportedRow row) =>
        $"{row.Category} {row.Labels} {row.Classified} {row.Payment.PaidOn ?? "-"}";

    private static ExtractionFixture Rows(params string[] rows)
    {
        var fixture = new ExtractionFixture();
        fixture.Records.Clear();
        fixture.Unknowns.Clear();
        foreach (var (index, row) in rows.Index())
        {
            var record = ExtractionFixture.ARecord(row);
            record["id"] = $"ccccccccccccccc{index + 1}";
            record["source"] = At($"B{index + 2}:D{index + 2}", ExtractionFixture.FileA);
            fixture.Records.Add(record);
        }

        return fixture;
    }

    private Task<ImportedRow> RowAsync(int number) => RecordOfAsync($"ccccccccccccccc{number}");

    private Task<int> MarkAsync(string extractId, string marks) =>
        Database.ExecuteAsync(
            $"""
            UPDATE records SET {marks}, user_classified_at = now()
             WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = $1)
            """,
            extractId
        );
}
