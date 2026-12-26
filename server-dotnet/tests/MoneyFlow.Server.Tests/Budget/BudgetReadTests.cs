using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Budget;

public sealed class BudgetReadTests(TestDatabase test) : BudgetTest(test)
{
    [Fact]
    public async Task Answer_The_Period_With_No_Lines_When_The_Month_Is_Empty() =>
        Assert.Equal($$"""{"month":"2026-12",{{December}},"lines":[]}""", await ReadAsync("?month=2026-12"));

    [Fact]
    public async Task Take_Refunds_Off_When_A_Category_Is_Planned()
    {
        await SetAsync(CarPlan);
        await AddAsync(Spend with { Amount = 12_000 });
        await AddAsync(Spend with { Amount = 3_000 });
        await AddAsync(Spend with { Amount = -2_000 });
        await AddAsync(Spend with { Amount = 700, Counted = false });

        await AssertLinesAsync(Line("ZZ-Car", "UAH", 50_000, 13_000));
    }

    [Fact]
    public async Task List_What_Has_No_Plan_When_Money_Was_Spent()
    {
        await AddAsync(Spend with { Category = "ZZ-Food", Amount = 700 });
        await AddAsync(Spend with { Category = null, Amount = 90 });
        await AddAsync(Spend with { Category = "ZZ-Food", Amount = 100_000, Direction = "income" });

        await AssertLinesAsync(
            Line("ZZ-Food", "UAH", null, 700),
            """{"category":null,"categoryKind":null,"currency":"UAH","plannedMinor":null,"spentMinor":90}"""
        );
    }

    [Fact]
    public async Task Keep_Each_Currency_On_Its_Own_Line_When_A_Category_Has_Two()
    {
        await SetAsync(CarPlan);
        await AddAsync(Spend with { Amount = 500, Currency = "USD" });

        await AssertLinesAsync(Line("ZZ-Car", "UAH", 50_000, 0), Line("ZZ-Car", "USD", null, 500));
    }

    [Fact]
    public async Task Show_Nothing_When_Only_Another_User_Has_A_Plan_And_A_Spend()
    {
        await SetAsync(CarPlan, AsBob);
        await (Spend with { Amount = 100 }).AddAsync(Test.Database, Bob.Id);

        await AssertLinesAsync();
    }

    [Fact]
    public async Task Answer_The_Month_Of_The_Period_When_A_Day_Is_Asked()
    {
        await SetAsync(CarPlan);

        Assert.Equal(
            $$"""{"month":"2026-12",{{December}},"lines":[{{Line("ZZ-Car", "UAH", 50_000, 0)}}]}""",
            await ReadAsync("?day=2027-01-10")
        );
    }

    [Fact]
    public async Task Use_The_Imported_Period_When_One_Starts_In_The_Month()
    {
        await AddAsync(
            Spend with
            {
                Day = "2026-11-10",
                Start = "2026-11-10",
                End = "2026-12-09",
                Amount = 400,
                Imported = true,
            }
        );

        Assert.Equal(
            $$"""{"month":"2026-11","period":{"start":"2026-11-10","end":"2026-12-09"},"lines":[{{Line("ZZ-Car", "UAH", null, 400)}}]}""",
            await ReadAsync("?month=2026-11")
        );
    }

    [Fact]
    public async Task Start_After_The_Sheet_Period_When_It_Ends_Inside_The_Month()
    {
        const string Next = """
            "period":{"start":"2026-11-20","end":"2026-12-15"}
            """;
        await AddAsync(
            new RecordSeed("2026-10-10", 1)
            {
                Start = "2026-10-10",
                End = "2026-11-19",
                Imported = true,
            }
        );
        await AddAsync(Spend with { Day = "2026-11-20", Start = "2026-11-20", End = "2026-12-15", Amount = 700 });

        Assert.Contains(Next, await ReadAsync("?day=2026-11-25"), StringComparison.Ordinal);
        Assert.Equal(
            $$"""{"month":"2026-11",{{Next}},"lines":[{{Line("ZZ-Car", "UAH", null, 700)}}]}""",
            await ReadAsync("?month=2026-11")
        );
    }

    [Fact]
    public async Task Keep_A_Plan_Under_Its_Month_When_The_Start_Day_Changes()
    {
        await SetAsync(CarPlan);

        await AsAlice.SendAsync("PUT", "/api/settings", new { periodStartDay = 1 });

        Assert.Equal(
            $$"""{"month":"2026-12","period":{"start":"2026-12-01","end":"2026-12-31"},"lines":[{{Line("ZZ-Car", "UAH", 50_000, 0)}}]}""",
            await ReadAsync("?month=2026-12")
        );
    }

    [Theory]
    [InlineData("", "request_invalid")]
    [InlineData("?month=2026-12&day=2026-12-20", "request_invalid")]
    [InlineData("?month=2026-13", "request_invalid")]
    [InlineData("?month=0000-01", "request_invalid")]
    [InlineData("?day=2026-02-30", "not_a_day")]
    [InlineData("?x=1", "request_invalid")]
    public async Task Refuse_The_Query_When_It_Names_No_Month(string query, string reason) =>
        AssertRefused(await AsAlice.SendAsync("GET", $"/api/budget{query}"), HttpStatusCode.BadRequest, reason);

    private async Task AssertLinesAsync(params string[] lines) =>
        Assert.Equal(
            $$"""{"month":"2026-12",{{December}},"lines":[{{string.Join(',', lines)}}]}""",
            await ReadAsync("?month=2026-12")
        );
}
