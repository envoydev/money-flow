using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;
using MoneyFlow.Server.Translations;
using Fingerprints = MoneyFlow.Server.DataFingerprint.Fingerprint;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class SheetImporterTests(TestDatabase test) : ImportTest(test)
{
    private static readonly string[] Tables =
    [
        "records",
        "balances",
        "record_flags",
        "record_tags",
        "categories",
        "tags",
        "source_files",
        "source_cells",
    ];

    [Fact]
    public async Task Load_Nothing_When_There_Is_No_Such_User()
    {
        Assert.Equal(new ImportResult(ImportOutcome.NoUser), await ImportAsync(new ExtractionFixture(), "nobody"));
        Assert.Equal(0, await CountAsync("source_files"));
    }

    [Fact]
    public async Task Load_Every_Row_When_The_Sheets_Are_New()
    {
        AssertFirstCounts(await LoadAsync());

        Assert.Equal("3 1 2 3 2 2 2 4", await RowCountsAsync());
        Assert.Equal(
            [(1250, "2026-03-20"), (-300, null), (100_000, "2026-04-02")],
            await Database.QueryAsync(
                """
                SELECT r.amount_minor, r.occurred_on FROM records r
                  JOIN source_cells c ON c.id = r.source_cell_id
                 WHERE r.user_id = $1 ORDER BY c.extract_id
                """,
                row => (row.Number("amount_minor"), row.DayOrNull("occurred_on")),
                Alice.Id
            )
        );
    }

    [Fact]
    public async Task Make_One_Label_When_It_Has_Two_Spellings()
    {
        var fixture = WithFirst("""{"tags":["ZZ-Inv"]}""");
        ExtractionFixture.Change(fixture.Records[2], """{"tags":["zz-inv"]}""");

        await LoadAsync(fixture);

        Assert.Equal(["ZZ-Inv"], await NamesAsync("SELECT name FROM tags ORDER BY name"));
        Assert.Equal(2, await CountAsync("record_tags"));
    }

    [Fact]
    public async Task Spell_A_Label_As_The_New_Sheets_When_It_Was_An_Import_Mark()
    {
        await LoadAsync(WithFirst("""{"category":"personal","tags":["personal"]}"""));

        await LoadAsync(WithFirst("""{"category":"personal","tags":["Personal"]}"""));

        Assert.Equal("Personal", (await RecordOfAsync(First)).Labels);
    }

    [Fact]
    public async Task Drop_An_Import_Mark_But_Not_A_Label_Of_The_User_When_No_Record_Carries_It()
    {
        await LoadAsync(WithFirst("""{"category":"daily","tags":["daily"]}"""));
        await Database.ExecuteAsync("INSERT INTO tags (user_id, name) VALUES ($1, 'ZZ-unused')", Alice.Id);

        await LoadAsync(WithFirst("""{"category":"daily","tags":["Everyday"]}"""));

        var names = await NamesAsync("SELECT name FROM tags");
        Assert.DoesNotContain("daily", names);
        Assert.Contains("Everyday", names);
        Assert.Contains("ZZ-unused", names);
    }

    [Fact]
    public async Task Make_Two_Records_When_One_Cell_Has_Two_Items()
    {
        var fixture = WithFirst("""{"id":"ccccccccccccccc1"}""");
        fixture.Records[0]["source"]!["item"] = 1;
        fixture.Records.Insert(
            1,
            ExtractionFixture.ARecord("""{"id":"ccccccccccccccc2","amount":"7.5","tags":["ZZ-daily","ZZ-gift"]}""")
        );
        fixture.Records[1]["source"]!["item"] = 2;

        await LoadAsync(fixture);

        Assert.Equal(
            [(1, 1250, "ZZ-daily"), (2, 750, "ZZ-daily,ZZ-gift")],
            await Database.QueryAsync(
                """
                SELECT c.item, r.amount_minor, string_agg(t.name, ',' ORDER BY t.name) AS tags
                  FROM records r
                  JOIN source_cells c ON c.id = r.source_cell_id
                  JOIN record_tags rt ON rt.record_id = r.id
                  JOIN tags t ON t.id = rt.tag_id
                 WHERE c.extract_id LIKE 'ccc%'
                 GROUP BY c.item, r.amount_minor ORDER BY c.item
                """,
                row => (row.Number("item"), row.Number("amount_minor"), row.Text("tags"))
            )
        );
    }

    [Fact]
    public async Task Replace_Only_Imported_Rows_When_It_Runs_Again()
    {
        var typed = await AddAppSpendAsync();
        await LoadAsync();
        var after = await RowCountsAsync();

        var again = await LoadAsync();

        Assert.Equal(3, again.PaidFrom.None);
        Assert.Equal(after, await RowCountsAsync());
        Assert.Equal(
            ["ZZ-app 4200"],
            await NamesAsync($"SELECT label || ' ' || amount_minor AS name FROM records WHERE id = {typed}")
        );
    }

    [Fact]
    public async Task Keep_The_Ukrainian_Names_When_It_Runs_Again()
    {
        const string Names = """
            SELECT 'c ' || name || coalesce(name_uk, '-') AS name FROM categories
            UNION ALL SELECT 'l ' || name || coalesce(name_uk, '-') FROM tags ORDER BY name
            """;
        await LoadAsync();
        await Database.ExecuteAsync("UPDATE categories SET name_uk = 'ЗЗ-к' || id");
        await Database.ExecuteAsync("UPDATE tags SET name_uk = 'ЗЗ-м' || id");
        var before = await NamesAsync(Names);

        await LoadAsync();

        Assert.Equal(4, before.Count);
        Assert.Equal(before, await NamesAsync(Names));
    }

    [Fact]
    public async Task Change_Nothing_When_Another_User_Has_The_Sheets()
    {
        await ImportAsync(new ExtractionFixture(), "bob");
        var before = await Fingerprints.TakeAsync(Database);

        Assert.Equal(new ImportResult(ImportOutcome.Claimed), await ImportAsync(new ExtractionFixture()));
        Assert.Empty(Fingerprints.Differing(before, await Fingerprints.TakeAsync(Database)));
    }

    [Theory]
    [InlineData("""{"currency":"GBP"}""", "currency not in the currencies table")]
    [InlineData("""{"amount":"0.055"}""", "bad amount")]
    public async Task Keep_The_Earlier_Import_When_An_Amount_Is_Wrong(string change, string rule)
    {
        await LoadAsync();
        var before = await Fingerprints.TakeAsync(Database);
        var fixture = new ExtractionFixture();
        ExtractionFixture.Change(fixture.Balances[0], change);

        var error = await Assert.ThrowsAsync<ExtractionError>(() => ImportAsync(fixture));

        Assert.Equal($"balances.jsonl bbbbbbbbbbbbbbb1: {rule}", error.Message);
        Assert.Empty(Fingerprints.Differing(before, await Fingerprints.TakeAsync(Database)));
    }

    [Fact]
    public async Task Count_And_Save_Nothing_When_It_Is_A_Dry_Run()
    {
        var result = await ImportAsync(new ExtractionFixture(), options: new ImportOptions(DryRun: true));

        Assert.Equal(ImportOutcome.Loaded, result.Outcome);
        AssertFirstCounts(result.Counts!);
        Assert.Equal("0 0 0 0 0 0 0 0", await RowCountsAsync());
    }

    [Fact]
    public async Task Change_Only_Its_Own_Ids_When_The_Same_Sheets_Come_Again()
    {
        await AddAppSpendAsync();
        await LoadAsync();
        await ClassifyAsync((await RecordOfAsync(First)).Id, "ZZ-mine", "ZZ-own");
        var before = await Fingerprints.TakeAsync(Database);

        await LoadAsync();

        Assert.Equal(
            ["record flags", "record labels", "records", "workbook balances"],
            Fingerprints.Differing(before, await Fingerprints.TakeAsync(Database)).Order(StringComparer.Ordinal)
        );
    }

    [Fact]
    public async Task Keep_The_Earlier_Import_When_The_Review_Refuses()
    {
        await LoadAsync();
        var record = await RecordOfAsync(First);
        await ClassifyAsync(record.Id, "ZZ-mine", "ZZ-own");
        var before = await Fingerprints.TakeAsync(Database);
        var fixture = new ExtractionFixture();
        fixture.Records.RemoveAt(0);
        long seen = 0;

        var result = await ImportAsync(
            fixture,
            options: new ImportOptions(
                Review: async (scope, _) =>
                {
                    var rows = await scope.QueryAsync("SELECT count(*) AS n FROM records WHERE user_id = $1", row =>
                        row.Number("n")
                    );
                    seen = rows[0];

                    return false;
                }
            )
        );

        Assert.Equal((ImportOutcome.Refused, 2), (result.Outcome, seen));
        Assert.Equal([record.Id], result.Counts!.LostMarks);
        Assert.Empty(Fingerprints.Differing(before, await Fingerprints.TakeAsync(Database)));
    }

    [Fact]
    public async Task Finish_One_After_The_Other_When_Two_Run_At_Once()
    {
        var counts = await Task.WhenAll(LoadAsync(), LoadAsync());

        Assert.Equal([3, 3], counts.Select(one => one.Records));
        Assert.Equal("3 1 2 3 2 2 2 4", await RowCountsAsync());
    }

    [Fact]
    public async Task Move_A_Typed_Record_When_An_Imported_Period_Holds_Its_Day()
    {
        var typed = await AddAppSpendAsync();

        await LoadAsync();

        Assert.Equal(
            ["2026-03-16 2026-04-15"],
            await NamesAsync($"SELECT period_start || ' ' || period_end AS name FROM records WHERE id = {typed}")
        );
    }

    private static void AssertFirstCounts(ImportCounts counts)
    {
        Assert.Equal(
            (3, 1, 2, 2, 2, 1),
            (counts.Records, counts.Balances, counts.Flags, counts.Categories, counts.Tags, counts.TotalsFailing)
        );
        Assert.Equal(new CellCounts(1, 0, 0), counts.Cells);
        Assert.Equal(new PaidFromCounts(0, 0, 0, 0, 2), counts.PaidFrom);
        Assert.Equal(new AccountCounts(0, 0, 0), counts.Accounts);
        Assert.Equal(
            (0, 0, 0, 0),
            (counts.ClassificationsKept, counts.ClassificationsLost, counts.PaidBillsKept, counts.MarksMoved)
        );
        Assert.Empty(counts.LostMarks);
        Assert.Empty(counts.BillsPaidInSheet);
        Assert.Empty(counts.Doubled);
        Assert.Equal(new WordedTexts(0, 0), counts.Texts);
    }

    private async Task<string> RowCountsAsync()
    {
        var counts = new List<long>();
        foreach (var table in Tables)
        {
            counts.Add(await CountAsync(table));
        }

        return string.Join(' ', counts);
    }
}
