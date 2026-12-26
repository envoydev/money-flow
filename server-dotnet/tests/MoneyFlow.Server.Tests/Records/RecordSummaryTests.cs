using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The sums of a filtered list, per currency and per label.</summary>
public sealed class RecordSummaryTests(TestDatabase test) : RecordsTest(test)
{
    private const string NoUah = """
        {"currency":"UAH","incomeMinor":0,"spendMinor":0,"savedMinor":0,"takenMinor":0,"setAsideMinor":0,
         "carriedMinor":0,"plannedMinor":0}
        """;

    [Fact]
    public async Task Answer_Each_Kind_Of_Sum_Per_Currency()
    {
        await AddRowsOfEveryKindAsync();
        await AddTransferAsync("savings:ZZ", 400);
        await AddTransferAsync("savings:ZZ", -50);
        await AddTransferAsync("mandatory", 60);
        await InsertRowAsync(Bob.Id, new Row { Amount = 9999 });

        AssertJson(
            """
            {"count":9,"totals":[
              {"currency":"UAH","incomeMinor":5000,"spendMinor":800,"savedMinor":400,"takenMinor":50,
               "setAsideMinor":60,"carriedMinor":900,"plannedMinor":300},
              {"currency":"USD","incomeMinor":0,"spendMinor":700,"savedMinor":0,"takenMinor":0,"setAsideMinor":0,
               "carriedMinor":0,"plannedMinor":0}]}
            """,
            await ReadAsync("summary?period=2026-11-16")
        );
    }

    [Fact]
    public async Task Count_A_Record_That_Is_Out_Of_The_Totals_And_Not_Sum_It()
    {
        await IdOfAsync(new { category = "daily", amountMinor = 100 });
        await IdOfAsync(
            new
            {
                category = "daily",
                amountMinor = 40,
                counted = false,
            }
        );
        await IdOfAsync(new { category = "other", amountMinor = 7 });

        AssertJson(
            """
            {"count":2,"totals":[{"currency":"UAH","incomeMinor":0,"spendMinor":100,"savedMinor":0,"takenMinor":0,
             "setAsideMinor":0,"carriedMinor":0,"plannedMinor":0}]}
            """,
            await ReadAsync("summary?category=daily")
        );
    }

    [Fact]
    public async Task Leave_The_Legs_Of_A_Move_Out_Of_The_Sums()
    {
        await MoveLegsAsync();

        AssertJson($$"""{"count":2,"totals":[{{NoUah}}]}""", await ReadAsync("summary"));
    }

    [Fact]
    public async Task Leave_A_Move_Leg_Out_Of_The_Savings_Whatever_Its_Category()
    {
        var (from, into) = await MoveLegsAsync();
        await ClassifyAsync(into, "savings:ZZ-car");
        await ClassifyAsync(from, "savings:ZZ-trip");

        AssertJson($"[{NoUah}]", (await ReadAsync("summary")).GetProperty("totals"));
    }

    [Fact]
    public async Task Answer_No_Lines_For_An_Empty_List() =>
        AssertJson("""{"count":0,"totals":[]}""", await ReadAsync("summary?label=nothing"));

    [Fact]
    public async Task Refuse_A_Limit_Which_A_Sum_Does_Not_Have()
    {
        var answer = await AsAlice.SendAsync("GET", $"{Records}/summary?limit=5");

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
    }

    [Fact]
    public async Task Give_A_Record_With_Two_Labels_To_Both_Lines()
    {
        await IdOfAsync(new { labels = new List<string> { "Food", "Bread" }, amountMinor = 100 });
        await IdOfAsync(new { labels = new List<string> { "Food" }, amountMinor = 50 });
        await IdOfAsync(new { amountMinor = 20 });
        await InsertRowAsync(Bob.Id, new Row { Amount = 5 });

        AssertJson(
            """
            {"items":[
              {"label":"Food","currency":"UAH","count":2,"incomeMinor":0,"spendMinor":150,"savedMinor":0,
               "takenMinor":0,"setAsideMinor":0,"carriedMinor":0,"plannedMinor":0},
              {"label":"Bread","currency":"UAH","count":1,"incomeMinor":0,"spendMinor":100,"savedMinor":0,
               "takenMinor":0,"setAsideMinor":0,"carriedMinor":0,"plannedMinor":0},
              {"label":null,"currency":"UAH","count":1,"incomeMinor":0,"spendMinor":20,"savedMinor":0,
               "takenMinor":0,"setAsideMinor":0,"carriedMinor":0,"plannedMinor":0}]}
            """,
            await ReadAsync("labels")
        );
    }

    [Fact]
    public async Task Never_Show_The_Own_Tags_Of_The_Import()
    {
        await ImportedAsync("daily", "daily", "savings");

        var items = (await ReadAsync("labels?category=daily")).GetProperty("items");

        Assert.Equal(JsonValueKind.Null, Assert.Single(items.EnumerateArray()).GetProperty("label").ValueKind);
    }

    [Fact]
    public async Task Keep_The_Label_Lines_To_The_Periods_Of_One_Year()
    {
        await InsertRowAsync(Alice.Id, new Row { Period = "2026-12-16", Amount = 10 });
        await InsertRowAsync(Alice.Id, new Row { Period = "2027-01-16", Amount = 90 });

        var items = (await ReadAsync("labels?year=2026")).GetProperty("items");

        Assert.Equal(10, Assert.Single(items.EnumerateArray()).GetProperty("spendMinor").GetInt64());
    }

    private static void AssertJson(string expected, JsonElement actual) =>
        Assert.True(JsonElement.DeepEquals(JsonElement.Parse(expected), actual), actual.GetRawText());

    private async Task AddRowsOfEveryKindAsync()
    {
        Row[] rows =
        [
            new() { Amount = 5000, Direction = "income" },
            new() { Amount = 1000 },
            new() { Amount = -200 },
            new() { Amount = 700, Currency = "USD" },
            new() { Amount = 300, Direction = "planned" },
            new() { Amount = 900, Direction = "carry_over" },
        ];
        foreach (var row in rows)
        {
            await InsertRowAsync(Alice.Id, row);
        }
    }

    private Task<long> AddTransferAsync(string category, int amountMinor) =>
        IdOfAsync(
            new
            {
                occurredOn = "2026-11-20",
                direction = "transfer",
                category,
                amountMinor,
            }
        );

    private Task<TestAnswer> ClassifyAsync(long id, string category) =>
        PatchAsync(
            id,
            new
            {
                category,
                labels = Array.Empty<string>(),
                counted = true,
            }
        );
}
