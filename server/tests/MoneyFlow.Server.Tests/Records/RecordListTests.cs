using System.Buffers.Text;
using System.Net;
using System.Text;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

public sealed class RecordListTests(TestDatabase test) : RecordRoutesTest(test)
{
    [Theory]
    [InlineData("?limit=0", "limit_range")]
    [InlineData("?limit=101", "limit_range")]
    [InlineData("?limit=abc", "request_invalid")]
    [InlineData("?cursor=not*base64", "request_invalid")]
    [InlineData("?cursor=bm9wZQ", "cursor_invalid")]
    [InlineData("?other=1", "request_invalid")]
    [InlineData("?month=2026-03", "request_invalid")]
    [InlineData("?period=2026-13-01", "not_a_day")]
    [InlineData("?period=march", "request_invalid")]
    public async Task Refuse_The_List_When_The_Query_Breaks_A_Rule(string query, string reason) =>
        AssertRefused(await AsAlice.SendAsync("GET", $"/api/records{query}"), HttpStatusCode.BadRequest, reason);

    [Fact]
    public async Task Refuse_The_Cursor_When_Its_Id_Has_More_Than_15_Digits()
    {
        var cursor = Base64Url.EncodeToString(
            Encoding.UTF8.GetBytes("""{"d":"2026-01-01","o":"2026-01-01","i":10000000000000000}""")
        );

        var answer = await AsAlice.SendAsync("GET", $"/api/records?cursor={cursor}");

        AssertRefused(answer, HttpStatusCode.BadRequest, "cursor_invalid");
    }

    [Fact]
    public async Task Page_The_Newest_First_When_A_Limit_Is_Given()
    {
        foreach (var day in new[] { "2026-01-20", "2026-02-20", "2026-03-20" })
        {
            await IdOfAsync($$"""{"occurredOn":"{{day}}"}""");
        }

        var first = await PageAsync("?limit=2");
        var second = await PageAsync($"?limit=2&cursor={first.Next}");

        Assert.Equal(["2026-03-16", "2026-02-16"], first.Starts);
        Assert.NotNull(first.Next);
        Assert.Equal(["2026-01-16"], second.Starts);
        Assert.Null(second.Next);
    }

    [Fact]
    public async Task Reach_Every_Record_Of_A_Period_When_A_Page_Ends_Inside_It()
    {
        var later = await IdOfAsync("""{"occurredOn":"2026-03-20"}""");
        var earlier = await IdOfAsync("""{"occurredOn":"2026-03-18"}""");

        var first = await PageAsync("?limit=1");

        Assert.Equal([later], await IdsOfAsync("?limit=1"));
        Assert.Equal([earlier], await IdsOfAsync($"?limit=1&cursor={first.Next}"));
    }

    [Fact]
    public async Task Reach_A_Record_With_No_Day_When_A_Page_Ends_Before_It()
    {
        await IdOfAsync("""{"occurredOn":"2026-05-20"}""");
        await Test.Database.ExecuteAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction)
            VALUES ($1, NULL, '2026-05-01', '2026-05-31', 500, 'UAH', 'income')
            """,
            Alice.Id
        );
        await IdOfAsync("""{"occurredOn":"2026-04-30"}""");

        var first = await PageAsync("?limit=1");
        var second = await PageAsync($"?limit=1&cursor={first.Next}");
        var third = await PageAsync($"?limit=1&cursor={second.Next}");

        Assert.Equal(["2026-05-16"], first.Starts);
        Assert.Equal(["2026-05-01"], second.Starts);
        Assert.Equal(["2026-04-16"], third.Starts);
    }

    [Fact]
    public async Task Show_No_Record_When_It_Is_Of_Another_User()
    {
        await IdOfAsync();

        Assert.Empty(await ItemsAsync("", AsBob));
    }

    [Theory]
    [InlineData("GET", "/api/records?limit=abc", null, "application/json")]
    [InlineData("POST", "/api/records", """{"amountMinor":"x"}""", "application/json")]
    [InlineData("POST", "/api/records", "x", "text/plain")]
    [InlineData("DELETE", "/api/records/abc", null, "application/json")]
    public async Task Ask_For_A_Session_Before_It_Checks_The_Input(
        string method,
        string path,
        string? body,
        string type
    )
    {
        var answer = await App.SendAsync(method, path, body is null ? null : TestApp.Json(body, type));

        Assert.Equal((HttpStatusCode.Unauthorized, "unauthenticated"), (answer.Status, answer.Code));
    }

    [Fact]
    public async Task Ask_For_The_Xsrf_Header_Before_It_Checks_The_Body()
    {
        var answer = await App.SendAsync("POST", "/api/records", new { amountMinor = "x" }, AsAlice.Cookies);

        Assert.Equal(HttpStatusCode.Forbidden, answer.Status);
    }

    [Fact]
    public async Task List_One_Period_And_One_Category_When_The_Filters_Name_Them()
    {
        await ImportedAsync(Alice.Id, "ZZ-daily");
        await IdOfAsync("""{"occurredOn":"2026-12-07","category":"ZZ-daily"}""");
        await IdOfAsync("""{"occurredOn":"2026-12-08"}""");
        await IdOfAsync("""{"occurredOn":"2026-12-20","category":"ZZ-daily"}""");

        Assert.Equal(3, (await ItemsAsync("?period=2026-11-16")).Count);
        Assert.Equal(2, (await ItemsAsync("?period=2026-11-16&category=ZZ-daily")).Count);
        Assert.Single(await ItemsAsync("?period=2026-11-16&category=-"));
    }

    [Fact]
    public async Task Find_A_Category_When_The_Filter_Has_Another_Spelling()
    {
        var id = await ImportedAsync(Alice.Id, "ZZ-Car");
        await ImportedAsync(Alice.Id, "ZZ-other");

        Assert.Equal([id], await IdsOfAsync("?category=zz-car"));
    }

    private async Task<(IReadOnlyList<string?> Starts, string? Next)> PageAsync(string query)
    {
        var body = BodyOf(await AsAlice.SendAsync("GET", $"/api/records{query}"), HttpStatusCode.OK);
        var starts = body.GetProperty("items")
            .EnumerateArray()
            .Select(item => item.GetProperty("periodStart").GetString())
            .ToList();

        return (starts, body.GetProperty("nextCursor").GetString());
    }
}
