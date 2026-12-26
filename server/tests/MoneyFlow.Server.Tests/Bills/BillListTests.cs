using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Bills;

public sealed class BillListTests(TestDatabase test) : BillTest(test)
{
    [Fact]
    public async Task Call_A_Bill_Overdue_When_Its_Day_Is_Before_The_Day_Of_The_Browser()
    {
        var yesterday = await AddAsync(Planned with { Day = "2026-11-30" });
        var today = await AddAsync(Planned);
        var tomorrow = await AddAsync(Planned with { Day = "2026-12-02" });

        Assert.Equal(
            new Dictionary<long, string?>
            {
                [yesterday] = "overdue",
                [today] = "to_pay",
                [tomorrow] = "to_pay",
            },
            await StatusesAsync()
        );
    }

    [Fact]
    public async Task Call_A_Bill_With_No_Day_Overdue_When_Its_Period_Is_Over()
    {
        var id = await AddAsync(Planned with { Day = null });

        Assert.Equal("to_pay", (await StatusesAsync("2026-12-15"))[id]);
        Assert.Equal("overdue", (await StatusesAsync("2026-12-16"))[id]);
    }

    [Fact]
    public async Task Show_The_Ukrainian_Text_When_A_Bill_Has_One()
    {
        var id = await AddAsync(Planned);
        await Test.Database.ExecuteAsync("UPDATE records SET label = 'ЗЗ-свет' WHERE id = $1", id);
        await Test.Database.ExecuteAsync(
            "INSERT INTO text_translations (user_id, original, uk) VALUES ($1, 'ЗЗ-свет', 'ЗЗ-світло')",
            Alice.Id
        );

        Assert.Equal("ЗЗ-світло", Assert.Single(await ListAsync()).GetProperty("note").GetString());
        Assert.Equal("ЗЗ-світло", (await PayAsync(id)).Json.GetProperty("note").GetString());
    }

    [Fact]
    public async Task List_The_Bill_Categories_And_Every_Planned_Record_When_There_Are_Others()
    {
        var spend = Planned with { Direction = "spend" };
        var paid = await AddAsync(spend);
        var aside = await AddAsync(Planned with { Direction = "transfer", Category = "planned" });
        var subscription = await AddAsync(spend with { Category = "subscriptions" });
        var own = await AddAsync(Planned with { Category = "ZZ-car" });
        await AddAsync(spend with { Category = "daily" });
        await AddAsync(spend with { Category = null });
        await AddAsync(Planned, Bob);

        Assert.Equal(
            new Dictionary<long, string?>
            {
                [paid] = "paid",
                [aside] = "set_aside",
                [subscription] = "paid",
                [own] = "to_pay",
            },
            await StatusesAsync()
        );
    }

    [Fact]
    public async Task Answer_An_Empty_List_When_The_Period_Has_No_Bills() =>
        Assert.Equal(
            """{"items":[]}""",
            (await AsAlice.SendAsync("GET", "/api/bills?period=2020-01-16&today=2026-12-01")).Text
        );

    [Theory]
    [InlineData("?period=2026-11-16&today=2026-02-30", "not_a_day")]
    [InlineData("?period=2026-02-30&today=2026-12-01", "not_a_day")]
    [InlineData("?period=2026-11-16", "request_invalid")]
    [InlineData("?period=2026-11-16&today=now", "request_invalid")]
    public async Task Refuse_The_Query_When_A_Day_Is_Wrong(string query, string reason) =>
        AssertRefused(await AsAlice.SendAsync("GET", $"/api/bills{query}"), HttpStatusCode.BadRequest, reason);
}
