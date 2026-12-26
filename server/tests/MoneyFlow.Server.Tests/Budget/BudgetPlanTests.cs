using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Budget;

public sealed class BudgetPlanTests(TestDatabase test) : BudgetTest(test)
{
    [Fact]
    public async Task Create_Update_And_Remove_A_Plan_When_Its_Amount_Changes()
    {
        var created = await SetAsync(CarPlan);
        var updated = await SetAsync(CarPlan with { AmountMinor = 60_000 });
        var removed = await SetAsync(CarPlan with { AmountMinor = 0 });

        Assert.Equal((HttpStatusCode.OK, Line("ZZ-Car", "UAH", 50_000, 0)), (created.Status, created.Text));
        Assert.Equal(Line("ZZ-Car", "UAH", 60_000, 0), updated.Text);
        Assert.Equal(Line("ZZ-Car", "UAH", null, 0), removed.Text);
        Assert.Equal((1, 0), await CountAsync());
    }

    [Theory]
    [InlineData("daily", "sheet", 500)]
    [InlineData("savings:ZZ-x", "savings", 500)]
    [InlineData("daily", "sheet", 0)]
    [InlineData("pot:ZZ-x", "pot", 0)]
    public async Task Send_The_Kind_When_The_Category_Is_Stored_Or_Not(string category, string kind, long amount)
    {
        var answer = await SetAsync(CarPlan with { Category = category, AmountMinor = amount });

        Assert.Equal(kind, answer.Json.GetProperty("categoryKind").GetString());
    }

    [Fact]
    public async Task Make_No_Category_When_There_Is_No_Plan_To_Remove()
    {
        var answer = await SetAsync(CarPlan with { AmountMinor = 0 });

        Assert.Equal((HttpStatusCode.OK, Line("ZZ-Car", "UAH", null, 0)), (answer.Status, answer.Text));
        Assert.Equal((0, 0), await CountAsync());
    }

    [Fact]
    public async Task Update_The_Same_Plan_When_The_Category_Is_Spelled_Another_Way()
    {
        await SetAsync(CarPlan);

        var answer = await SetAsync(CarPlan with { Category = " zz-CAR ", AmountMinor = 7 });

        Assert.Equal(Line("ZZ-Car", "UAH", 7, 0), answer.Text);
        Assert.Equal((1, 1), await CountAsync());
    }

    [Fact]
    public async Task Answer_What_Was_Spent_When_A_Plan_Is_Set()
    {
        await AddAsync(Spend with { Amount = 1_200 });

        Assert.Equal(Line("ZZ-Car", "UAH", 50_000, 1_200), (await SetAsync(CarPlan)).Text);
        Assert.Equal(Line("ZZ-Car", "UAH", null, 1_200), (await SetAsync(CarPlan with { AmountMinor = 0 })).Text);
    }

    [Theory]
    [InlineData("""{"month":"2026-13","category":"ZZ","currency":"UAH","amountMinor":5}""", "request_invalid")]
    [InlineData("""{"month":"2026-12","category":"ZZ","currency":"UAH","amountMinor":-1}""", "request_invalid")]
    [InlineData("""{"month":"2026-12","category":"ZZ","currency":"UAH","amountMinor":1.5}""", "request_invalid")]
    [InlineData("""{"month":"2026-12","category":"ZZ","currency":"UAH"}""", "request_invalid")]
    [InlineData("""{"month":"2026-12","category":" ","currency":"UAH","amountMinor":5}""", "name_blank")]
    [InlineData("""{"month":"2026-12","category":"-","currency":"UAH","amountMinor":5}""", "category_reserved")]
    [InlineData("""{"month":"2026-12","category":"ZZ","currency":"ZZZ","amountMinor":5}""", "currency_unknown")]
    public async Task Write_Nothing_When_The_Plan_Breaks_A_Rule(string body, string reason)
    {
        AssertRefused(
            await AsAlice.SendAsync("PUT", "/api/budget/plans", TestApp.Json(body)),
            HttpStatusCode.BadRequest,
            reason
        );
        Assert.Equal((0, 0), await CountAsync());
    }

    [Fact]
    public async Task Copy_The_Latest_Earlier_Month_And_Keep_What_Is_There_When_Plans_Are_Copied()
    {
        await SetAsync(CarPlan with { Month = "2026-09", AmountMinor = 1 });
        await SetAsync(CarPlan with { Month = "2026-10" });
        await SetAsync(CarPlan with { Month = "2026-10", Category = "ZZ-Food", AmountMinor = 300 });
        await SetAsync(CarPlan with { Category = "ZZ-Food", AmountMinor = 9 });
        await SetAsync(CarPlan with { Month = "2026-11", AmountMinor = 777 }, AsBob);

        var answer = await CopyAsync("2026-12");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal(
            $$"""{"copied":1,"from":"2026-10","budget":{"month":"2026-12",{{December}},"lines":[{{Line("ZZ-Car", "UAH", 50_000, 0)}},{{Line("ZZ-Food", "UAH", 9, 0)}}]"""
                + "}}",
            answer.Text
        );
    }

    [Fact]
    public async Task Copy_Nothing_When_No_Earlier_Month_Has_A_Plan() =>
        Assert.Equal(
            $$"""{"copied":0,"from":null,"budget":{"month":"2026-12",{{December}},"lines":[]""" + "}}",
            (await CopyAsync("2026-12")).Text
        );

    [Theory]
    [InlineData("2026-13")]
    [InlineData("0000-01")]
    public async Task Refuse_A_Copy_When_The_Month_Is_None(string month) =>
        AssertRefused(await CopyAsync(month), HttpStatusCode.BadRequest, "request_invalid");

    private Task<TestAnswer> CopyAsync(string month) =>
        AsAlice.SendAsync("POST", "/api/budget/plans/copy", new { month });

    private async Task<(long Categories, long Plans)> CountAsync() =>
        Assert.Single(
            await Test.Database.QueryAsync(
                "SELECT (SELECT count(*) FROM categories) AS names, (SELECT count(*) FROM category_plans) AS plans",
                row => (row.Number("names"), row.Number("plans"))
            )
        );
}
