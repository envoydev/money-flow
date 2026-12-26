using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Records;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class ImportComparisonTests
{
    private const string First = "aaaaaaaaaaaaaaa1";

    private static readonly CurrencyExponents Exponents = new(new Dictionary<string, int> { ["UAH"] = 2, ["USD"] = 2 });

    private static readonly Dictionary<string, Func<ImportedRecord, ImportedRecord>> Changes = new()
    {
        ["amount"] = record => record with { AmountMinor = 1251 },
        ["currency"] = record => record with { Currency = "USD" },
        ["date"] = record => record with { Day = "2026-03-21" },
        ["period"] = record => record with { PeriodEnd = "2026-04-16" },
        ["direction"] = record => record with { Direction = Direction.Income },
        ["label"] = record => record with { Label = "ZZ-other" },
        ["category"] = record => record with { Category = "ZZ-salary" },
        ["tags"] = record => record with { Tags = [] },
    };

    public static TheoryData<string> ChangedFields => [.. Changes.Keys];

    [Fact]
    public async Task Find_No_Difference_When_The_Database_Holds_The_Extraction()
    {
        var extraction = await ReadAsync(new ExtractionFixture());

        var report = ImportComparison.Of(extraction, RowsOf(extraction), Exponents);

        Assert.True(report.Passed);
        Assert.Equal(new Tally(3, 3, 3), report.Records);
        Assert.Equal(new Tally(1, 1, 1), report.Balances);
        Assert.Equal(new Tally(2, 2, 2), report.Flags);
        Assert.Equal((2, 2), (report.CategoryTotals.Groups, report.TagTotals.Groups - 1));
    }

    [Theory]
    [MemberData(nameof(ChangedFields))]
    public async Task Name_The_Field_Once_When_It_Is_Wrong(string field)
    {
        var report = await CompareAsync(new ExtractionFixture(), 0, Changes[field]);

        Assert.Equal([new Difference(RowKind.Record, First, field)], report.Differences);
        Assert.Equal(2, report.Records.Matching);
        Assert.False(report.Passed);
    }

    [Fact]
    public async Task Find_No_Difference_When_Names_Have_Another_Case_Or_Order()
    {
        var report = await CompareAsync(new ExtractionFixture(), 2, record =>
            record with
            {
                Category = "zz-SALARY",
                Tags = ["zz-work", "ZZ-DAILY"],
            }
        );

        Assert.True(report.Passed);
    }

    [Fact]
    public async Task Match_Two_Spellings_Of_The_Sheets_When_The_Database_Has_One()
    {
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(fixture.Records[0], """{"category":"ZZ-Pot","tags":["ZZ-Inv"]}""");
        ExtractionFixture.Change(fixture.Records[2], """{"category":"zz-pot","tags":["zz-inv"]}""");

        var report = await CompareAsync(fixture, 2, record => record with { Category = "ZZ-Pot", Tags = ["ZZ-Inv"] });

        Assert.True(report.Passed);
    }

    [Fact]
    public async Task Name_The_Record_When_It_Is_On_One_Side_Only()
    {
        var extraction = await ReadAsync(new ExtractionFixture());
        var rows = RowsOf(extraction);
        var extra = rows.Records[0] with { ExtractId = "ffffffffffffffff" };

        var report = ImportComparison.Of(
            extraction,
            rows with
            {
                Records = [.. rows.Records.Skip(1), extra],
            },
            Exponents
        );

        Assert.Equal(
            [
                new Difference(RowKind.Record, First, "missing in database"),
                new Difference(RowKind.Record, "ffffffffffffffff", "only in database"),
            ],
            report.Differences
        );
    }

    [Fact]
    public async Task Name_A_Balance_And_A_Flag_When_They_Are_Wrong()
    {
        var extraction = await ReadAsync(new ExtractionFixture());
        var rows = RowsOf(extraction);

        var report = ImportComparison.Of(
            extraction,
            rows with
            {
                Balances = [rows.Balances[0] with { Kind = "ZZ-debt" }],
                Flags = [rows.Flags[1], new RecordFlag(First, "ZZ-doubt")],
            },
            Exponents
        );

        Assert.Equal(
            [
                new Difference(RowKind.Balance, "bbbbbbbbbbbbbbb1", "kind"),
                new Difference(RowKind.Flag, "aaaaaaaaaaaaaaa2", "missing in database"),
                new Difference(RowKind.Flag, First, "only in database"),
            ],
            report.Differences
        );
        Assert.Equal(
            "check did not pass (0 records, 1 balances, 2 flags, 0 category totals and 0 label totals differ)",
            report.FailureSummary
        );
    }

    [Fact]
    public async Task List_The_Totals_When_A_Wrong_Amount_Moves_Them()
    {
        var report = await CompareAsync(new ExtractionFixture(), 0, Changes["amount"]);

        Assert.Equal(
            [new GroupDifference("ZZ-food", "spend", "UAH", new GroupSum(2, 950), new GroupSum(2, 951))],
            report.CategoryTotals.Differing
        );
        Assert.Equal(["ZZ-daily"], report.TagTotals.Differing.Select(group => group.Name));
    }

    [Fact]
    public async Task List_A_Record_When_It_Has_No_Label_Or_Was_Kept_Whole()
    {
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(fixture.Records[0], """{"category":"daily","tags":["daily"]}""");
        ExtractionFixture.Change(fixture.Records[1], """{"category":"mandatory","tags":["mandatory","ZZ-sport"]}""");
        ExtractionFixture.Change(fixture.Unknowns[0], $$"""{"seen":"{{ImportComparison.KeptWhole}}"}""");

        var report = await CompareAsync(fixture, 0, record => record);

        Assert.Equal([First], report.MissingLabels.Select(record => record.Id));
        Assert.Equal(["aaaaaaaaaaaaaaa2"], report.KeptWhole.Select(record => record.Id));
        Assert.True(report.Passed);
    }

    [Fact]
    public async Task Name_A_Record_When_It_Counts_And_The_Sheet_Leaves_It_Out()
    {
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(fixture.Records[0], """{"tags":["not_counted"]}""");

        Assert.Empty((await CompareAsync(fixture, 0, record => record)).Differences);
        var wrong = await CompareAsync(fixture, 0, record => record with { Counted = true });
        Assert.Equal(["counted"], wrong.Differences.Select(difference => difference.Field));
    }

    [Theory]
    [InlineData("planned", "")]
    [InlineData("spend", "direction")]
    public async Task Accept_A_Paid_Bill_Only_When_The_Sheet_Still_Plans_It(string direction, string wrong)
    {
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(fixture.Records[0], $$"""{"direction":"{{direction}}"}""");

        var report = await CompareAsync(fixture, 0, record =>
            record with
            {
                Direction = Direction.Spend,
                PaidByYou = true,
            }
        );

        Assert.Equal(wrong, string.Join(',', report.Differences.Select(difference => difference.Field)));
        Assert.Equal(1, report.PaidByYou);
    }

    [Theory]
    [InlineData("savings:ZZ-bank", "savings", "pot")]
    [InlineData("pot:ZZ-cafe", "pot", "custom")]
    public async Task Fail_When_The_Category_Is_Not_Of_The_Kind_That_The_Sheet_Marks(
        string category,
        string mark,
        string stored
    )
    {
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(
            fixture.Records[0],
            $$"""{"category":"{{category}}","tags":["{{mark}}","ZZ-label"]}"""
        );

        var wrong = await CompareAsync(fixture, 0, record =>
            record with
            {
                CategoryKind = CategoryKinds.Parse(stored),
            }
        );
        var right = await CompareAsync(fixture, 0, record => record);

        Assert.Equal([new Difference(RowKind.Record, First, "category kind")], wrong.Differences);
        Assert.Empty(right.Differences);
    }

    [Theory]
    [InlineData("Savings")]
    [InlineData("savings")]
    public async Task Accept_A_Sheet_Category_When_A_Label_Has_The_Name_Of_A_Mark(string label)
    {
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(fixture.Records[0], $$"""{"category":"daily","tags":["daily","{{label}}"]}""");

        var report = await CompareAsync(fixture, 0, record => record with { CategoryKind = CategoryKind.Sheet });

        Assert.Empty(report.Differences);
    }

    [Theory]
    [InlineData(1250, "")]
    [InlineData(1251, "amount")]
    public async Task Compare_A_Classified_Record_Only_By_What_The_User_Cannot_Set(long amount, string wrong)
    {
        var report = await CompareAsync(new ExtractionFixture(), 0, record =>
            record with
            {
                AmountMinor = amount,
                Category = "ZZ-mine",
                CategoryKind = CategoryKind.Custom,
                Tags = ["ZZ-own"],
                Counted = false,
                ClassifiedByYou = true,
            }
        );

        Assert.Equal(wrong, string.Join(',', report.Differences.Select(difference => difference.Field)));
        Assert.Equal(1, report.ClassifiedByYou);
        Assert.Equal(wrong.Length == 0, report.Passed);
    }

    private static async Task<CheckReport> CompareAsync(
        ExtractionFixture fixture,
        int index,
        Func<ImportedRecord, ImportedRecord> change
    )
    {
        var extraction = await ReadAsync(fixture);
        var rows = RowsOf(extraction);
        var records = rows.Records.Select((record, at) => at == index ? change(record) : record);

        return ImportComparison.Of(extraction, rows with { Records = [.. records] }, Exponents);
    }

    private static ImportedRows RowsOf(Extraction extraction)
    {
        var expected = ExpectedRows.Of(extraction, Exponents);

        return new ImportedRows(expected.Records, expected.Balances, expected.Flags, []);
    }

    private static async Task<Extraction> ReadAsync(ExtractionFixture fixture)
    {
        var folder = await fixture.WriteAsync();
        try
        {
            return await ExtractionReader.ReadAsync(folder);
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }
}
