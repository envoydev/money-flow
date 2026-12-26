using System.Text.Json.Nodes;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class ExtractionReaderTests
{
    private const string Sheet = "ZZ-sheet";

    private static readonly string[] EmptyCell = ["", " ", "\r"];

    [Fact]
    public async Task Read_Every_Part_When_The_Extraction_Is_Whole()
    {
        var extraction = await ReadAsync(new ExtractionFixture());

        Assert.Equal(
            ["aaaaaaaaaaaaaaa1", "aaaaaaaaaaaaaaa2", "aaaaaaaaaaaaaaa3"],
            extraction.Records.Select(record => record.Id)
        );
        var second = extraction.Records[1];
        Assert.Equal((null, "2026-03-16", "2026-04-15"), (second.Date, second.PeriodStart, second.PeriodEnd));
        Assert.Equal(("-3", null, 0), (second.Amount, second.Label, second.Tags.Count));
        Assert.Single(extraction.Balances);
        Assert.Equal(
            [
                new RecordFlag("aaaaaaaaaaaaaaa2", "a negative amount in a spend block"),
                new RecordFlag("aaaaaaaaaaaaaaa3", "an amount with more decimals than its number format shows"),
            ],
            extraction.Flags
        );
        Assert.Equal([Skipped("text in an amount cell", "not a number, so no record was made")], extraction.Skipped);
        Assert.Equal(
            [
                new SourceFile(ExtractionFixture.FileA, new string('a', 64), "L05"),
                new SourceFile(ExtractionFixture.FileB, new string('b', 64), "L05"),
            ],
            extraction.Files
        );
    }

    [Fact]
    public async Task Read_The_Totals_When_Reconcile_Ran()
    {
        var extraction = await ReadAsync(new ExtractionFixture());

        Assert.Equal(
            [
                new SheetTotal(ExtractionFixture.FileA, Sheet, "B30", "pass", "1000", "1000", "0", 0, ""),
                new SheetTotal(ExtractionFixture.FileB, Sheet, "D20", "fail", "1000", "1005", "-5", 0, ""),
                new SheetTotal(ExtractionFixture.FileB, Sheet, "E20", "unverifiable", null, null, null, 0, "ZZ-reason"),
            ],
            extraction.Totals
        );
        var mismatch = Assert.Single(extraction.Mismatches);
        Assert.Equal((ExtractionFixture.FileB, "ZZ-sheet!D20"), (mismatch.File, Assert.Single(mismatch.Failing)));
    }

    [Theory]
    [InlineData("records.jsonl", "extract")]
    [InlineData("balances.jsonl", "extract")]
    [InlineData("unknowns.jsonl", "extract")]
    [InlineData("layouts.json", "layouts")]
    [InlineData("inventory/manifest.json", "inventory")]
    [InlineData("reconciliation.json", "reconcile")]
    public async Task Name_The_Tool_To_Run_When_A_File_Is_Missing(string name, string step)
    {
        var folder = await new ExtractionFixture().WriteAsync(name);

        var error = await Assert.ThrowsAsync<ExtractionError>(() => ExtractionReader.ReadAsync(folder));

        Assert.Equal($"{name} is missing - run -m tools.sheets.{step} first", error.Message);
    }

    [Fact]
    public async Task Make_One_Cell_When_Two_Skipped_Rows_Share_A_Range()
    {
        var fixture = new ExtractionFixture();
        var second = ExtractionFixture.AnUnread("H9");
        fixture.Unknowns.Add(
            ExtractionFixture.Change(second, """{"seen":"ZZ-second-seen","unclear":"ZZ-second-question"}""")
        );

        Assert.Equal(
            [
                Skipped(
                    "text in an amount cell; ZZ-second-seen",
                    "not a number, so no record was made; ZZ-second-question"
                ),
            ],
            (await ReadAsync(fixture)).Skipped
        );
    }

    [Fact]
    public async Task Ask_For_Reconcile_Again_When_It_Wrote_No_Totals()
    {
        var fixture = new ExtractionFixture();
        fixture.Reconciliation[1].Remove("totals");

        Assert.Equal(
            "reconciliation.json file 2: no totals - run -m tools.sheets.reconcile again",
            await RefusalAsync(fixture)
        );
    }

    [Fact]
    public async Task Name_The_Line_And_Not_Its_Text_When_It_Is_No_Json()
    {
        var folder = await new ExtractionFixture().WriteAsync();
        await File.AppendAllTextAsync(
            Path.Combine(folder, "records.jsonl"),
            "\n{\"ZZ-secret\": oops}\n",
            TestContext.Current.CancellationToken
        );

        var error = await Assert.ThrowsAsync<ExtractionError>(() => ExtractionReader.ReadAsync(folder));

        Assert.Equal("records.jsonl line 4: not valid JSON", error.Message);
        Assert.Null(error.InnerException);
    }

    [Fact]
    public async Task Refuse_When_There_Is_No_Record()
    {
        var fixture = new ExtractionFixture();
        var folder = await fixture.WriteAsync();
        await File.WriteAllTextAsync(
            Path.Combine(folder, "records.jsonl"),
            string.Join('\n', EmptyCell),
            TestContext.Current.CancellationToken
        );

        var error = await Assert.ThrowsAsync<ExtractionError>(() => ExtractionReader.ReadAsync(folder));

        Assert.Equal("records.jsonl has no rows - run -m tools.sheets.extract first", error.Message);
    }

    [Theory]
    [InlineData("""{"amount":"ZZ-twelve"}""", "amount")]
    [InlineData("""{"amount":"1e3"}""", "amount")]
    [InlineData("""{"date":"2026-02-30"}""", "date")]
    [InlineData("""{"period_start":"ZZ-soon"}""", "period_start")]
    [InlineData("""{"direction":"ZZ-gift"}""", "direction")]
    [InlineData("""{"currency":"uah"}""", "currency")]
    [InlineData("""{"tags":["ZZ-daily",1]}""", "tags")]
    public async Task Name_The_Record_And_The_Field_When_One_Is_Wrong(string change, string field)
    {
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(fixture.Records[0], change);

        Assert.Equal($"records.jsonl aaaaaaaaaaaaaaa1: bad {field}", await RefusalAsync(fixture));
    }

    [Fact]
    public async Task Take_Item_Zero_When_A_Source_Names_None()
    {
        var fixture = new ExtractionFixture();
        fixture.Records[1]["source"]!["item"] = 2;

        Assert.Equal([0, 2, 0], (await ReadAsync(fixture)).Records.Select(record => record.Source.Item));
    }

    [Theory]
    [InlineData("-1")]
    [InlineData("1.5")]
    [InlineData("\"1\"")]
    public async Task Refuse_When_An_Item_Is_No_Count(string item)
    {
        var fixture = new ExtractionFixture();
        fixture.Records[0]["source"]!["item"] = JsonNode.Parse(item);

        Assert.Equal("records.jsonl aaaaaaaaaaaaaaa1 source: bad item", await RefusalAsync(fixture));
    }

    [Fact]
    public async Task Refuse_When_A_Doubt_Points_At_No_Record()
    {
        var fixture = new ExtractionFixture();
        fixture.Unknowns[0]["record_id"] = "ffffffffffffffff";

        Assert.Equal(
            "unknowns.jsonl line 1: record ffffffffffffffff is not in records.jsonl",
            await RefusalAsync(fixture)
        );
    }

    [Fact]
    public async Task Refuse_When_A_Workbook_Is_In_No_Layout_Group()
    {
        var fixture = new ExtractionFixture();
        fixture.Groups[0]["files"] = new JsonArray(ExtractionFixture.FileA);

        Assert.Equal("source file 2: in no layout group of layouts.json", await RefusalAsync(fixture));
    }

    [Fact]
    public async Task Refuse_When_The_Inventory_Does_Not_List_A_Workbook()
    {
        var fixture = new ExtractionFixture();
        fixture.Manifest.RemoveAt(0);

        Assert.Equal("source file 1: not in inventory/manifest.json", await RefusalAsync(fixture));
    }

    private static SkippedCell Skipped(string seen, string question) =>
        new(ExtractionFixture.FileB, Sheet, "H9", seen, question);

    private static async Task<Extraction> ReadAsync(ExtractionFixture fixture) =>
        await ExtractionReader.ReadAsync(await fixture.WriteAsync());

    private static async Task<string> RefusalAsync(ExtractionFixture fixture)
    {
        var folder = await fixture.WriteAsync();

        return (await Assert.ThrowsAsync<ExtractionError>(() => ExtractionReader.ReadAsync(folder))).Message;
    }
}
