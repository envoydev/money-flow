using System.Net;
using System.Text;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The search, the filters and the pages of the list.</summary>
public sealed class RecordSearchTests(TestDatabase test) : RecordsTest(test)
{
    public static TheoryData<string> BadQueries { get; } =
    [
        "?q=",
        "?flow=up",
        "?counted=maybe",
        "?cameBack=maybe",
        "?planned=1",
        "?account=x",
        "?year=26",
        "?" + string.Join('&', Enumerable.Range(0, 51).Select(i => $"qc=c{i}")),
    ];

    [Fact]
    public async Task Find_A_Text_In_Notes_And_Labels_Of_The_Own_User()
    {
        var note = await IdOfAsync(new { note = "Morning Coffee" });
        var label = await IdOfAsync(new { labels = new List<string> { "Coffee beans" } });
        await IdOfAsync(new { note = "Tea" });
        await InsertRowAsync(Bob.Id, new Row { Note = "coffee of bob" });

        Assert.Equal([note, label], (await IdsOfAsync("?q=coffee")).Order());
        Assert.Single(await IdsOfAsync("?q=coffee", AsBob));
    }

    [Fact]
    public async Task Find_The_Categories_Whose_Shown_Name_Holds_The_Text()
    {
        var daily = await IdOfAsync(new { category = "daily" });
        var cafe = await IdOfAsync(new { category = "pot:Cafe" });
        var note = await IdOfAsync(new { note = "every day" });

        Assert.Equal([daily, note], (await IdsOfAsync("?q=every&qc=daily")).Order());
        Assert.Equal([daily, cafe, note], (await IdsOfAsync("?q=every&qc=daily&qc=pot%3ACafe")).Order());
    }

    [Fact]
    public async Task Find_The_Ukrainian_Name_Of_A_Label_And_Of_A_Category()
    {
        var label = await IdOfAsync(new { labels = new List<string> { "ZZ-Fuel" } });
        var category = await IdOfAsync(new { category = "ZZ-Car" });
        await IdOfAsync(new { labels = new List<string> { "ZZ-Tea" }, category = "ZZ-Home" });
        await Test.Database.ExecuteAsync("UPDATE tags SET name_uk = 'ЗЗ-Пальне для авто' WHERE name = 'ZZ-Fuel'");
        await Test.Database.ExecuteAsync("UPDATE categories SET name_uk = 'ЗЗ-Авто' WHERE name = 'ZZ-Car'");

        Assert.Equal([label, category], (await IdsOfAsync(Query("АВТО"))).Order());
    }

    [Fact]
    public async Task Find_A_Note_By_Its_Stored_And_Its_Ukrainian_Text()
    {
        await Test.Database.ExecuteAsync(
            "INSERT INTO text_translations (user_id, original, uk) VALUES ($1, 'ЗЗ-хлеб', 'ЗЗ-хліб')",
            Alice.Id
        );
        var bread = await IdOfAsync(new { note = "ЗЗ-хлеб" });
        await IdOfAsync(new { note = "ЗЗ-сир" });
        await InsertRowAsync(Bob.Id, new Row { Note = "ЗЗ-хлеб" });

        Assert.Equal([bread], await IdsOfAsync(Query("ХЛЕБ")));
        Assert.Equal([bread], await IdsOfAsync(Query("ХЛІБ")));
        Assert.Empty(await IdsOfAsync(Query("ХЛІБ"), AsBob));
    }

    [Fact]
    public async Task Read_The_Search_Signs_Of_Sql_As_Plain_Text()
    {
        var percent = await IdOfAsync(new { note = "100% cotton" });
        await IdOfAsync(new { note = "1000 cotton" });
        var underscore = await IdOfAsync(new { note = "a_b" });
        await IdOfAsync(new { note = "axb" });
        var slash = await IdOfAsync(new { note = "c\\d" });

        Assert.Equal([percent], await IdsOfAsync("?q=100%25"));
        Assert.Equal([underscore], await IdsOfAsync("?q=a_b"));
        Assert.Equal([slash], await IdsOfAsync("?q=c%5Cd"));
    }

    [Fact]
    public async Task Match_No_Tag_That_The_Import_Added_For_Itself()
    {
        await ImportedAsync("daily", "daily", "savings");

        Assert.Empty(await IdsOfAsync("?q=savings"));
        Assert.Empty(await IdsOfAsync("?label=savings"));
        Assert.Empty(await IdsOfAsync("?label=daily"));
    }

    [Fact]
    public async Task Keep_One_Label_In_Any_Spelling_Or_The_Records_With_None()
    {
        var food = await IdOfAsync(new { labels = new List<string> { "Food", "Bread" } });
        var none = await IdOfAsync();

        Assert.Equal([food], await IdsOfAsync("?label=food"));
        Assert.Equal([none], await IdsOfAsync("?label=-"));
    }

    [Fact]
    public async Task Keep_One_Account_The_Counted_Or_The_Planned_Records()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var inBank = await IdOfAsync(new { storageId = bank });
        var hidden = await IdOfAsync(new { counted = false });
        var planned = await IdOfAsync(new { direction = "planned" });

        Assert.Equal([inBank], await IdsOfAsync($"?account={bank}"));
        Assert.Equal([hidden], await IdsOfAsync("?counted=no"));
        Assert.DoesNotContain(hidden, await IdsOfAsync("?counted=yes"));
        Assert.Equal([planned], await IdsOfAsync("?planned=yes"));
        Assert.DoesNotContain(planned, await IdsOfAsync("?planned=no"));
    }

    [Fact]
    public async Task Split_Deposits_And_Withdraws_By_Type_And_Sign()
    {
        var spend = await IdOfAsync();
        var refund = await IdOfAsync(new { amountMinor = -100 });
        var income = await IdOfAsync(new { direction = "income" });
        var planned = await IdOfAsync(new { direction = "planned" });
        var putIn = await IdOfAsync(new { direction = "transfer", category = Saving });
        var takenOut = await IdOfAsync(
            new
            {
                direction = "transfer",
                category = Saving,
                amountMinor = -5,
            }
        );

        Assert.Equal([spend, planned, takenOut], (await IdsOfAsync("?flow=withdraw")).Order());
        Assert.Equal([refund, income, putIn], (await IdsOfAsync("?flow=deposit")).Order());
    }

    [Fact]
    public async Task Keep_The_Periods_That_Start_In_One_Year()
    {
        var inYear = await InsertRowAsync(Alice.Id, new Row { Period = "2026-12-16" });
        await InsertRowAsync(Alice.Id, new Row { Period = "2027-01-16" });

        Assert.Equal([inYear], await IdsOfAsync("?year=2026"));
    }

    [Fact]
    public async Task List_By_Day_With_No_Day_Last_And_Page_Over_Equal_Days()
    {
        var early = await OnAsync("2026-11-20");
        var late = await OnAsync("2026-12-01");
        var noDay = await OnAsync(null);
        long[] twins = [await OnAsync("2026-11-25"), await OnAsync("2026-11-25"), await OnAsync("2026-11-25")];

        Assert.Equal([late, twins[2], twins[1], twins[0], early, noDay], await AllPagesAsync());
    }

    [Fact]
    public async Task Refuse_A_Cursor_Of_The_Old_Shape()
    {
        var old = Convert
            .ToBase64String(Encoding.UTF8.GetBytes("""{"d":"2026-11-16","i":5}"""))
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');

        var answer = await AsAlice.SendAsync("GET", $"{Records}?cursor={old}");

        AssertRefused(answer, HttpStatusCode.BadRequest, "cursor_invalid");
    }

    [Theory]
    [MemberData(nameof(BadQueries))]
    public async Task Refuse_A_Query_That_Is_Wrong(string query)
    {
        var answer = await AsAlice.SendAsync("GET", Records + query);

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
    }

    private static string Query(string text) => "?q=" + Uri.EscapeDataString(text);

    private Task<long> OnAsync(string? day) => InsertRowAsync(Alice.Id, new Row { Day = day });

    private async Task<IReadOnlyList<long>> AllPagesAsync()
    {
        var seen = new List<long>();
        string? cursor = null;
        do
        {
            var page = await PageAsync(cursor is null ? "?limit=2" : $"?limit=2&cursor={cursor}");
            seen.AddRange(page.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetInt64()));
            var next = page.GetProperty("nextCursor");
            cursor = next.ValueKind == JsonValueKind.Null ? null : next.GetString();
        } while (cursor is not null);

        return seen;
    }
}
