using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Savings;

public sealed class SavingsGoalTests(TestDatabase test) : SavingsTest(test)
{
    [Fact]
    public async Task Set_Change_And_Remove_A_Goal_When_The_Saving_Is_There()
    {
        await AddAsync(November with { Amount = 20_000 });

        var set = await SetAsync(
            new
            {
                category = Car,
                currency = "UAH",
                targetMinor = 290_000,
                dueOn = "2027-06-01",
            }
        );
        Assert.Equal((HttpStatusCode.OK, """{"targetMinor":290000,"dueOn":"2027-06-01"}"""), (set.Status, set.Text));
        await AssertGoalsAsync("""{"targetMinor":290000,"dueOn":"2027-06-01"}""");

        await SetAsync(
            new
            {
                category = "SAVINGS:zz-car",
                currency = "UAH",
                targetMinor = 1,
                dueOn = (string?)null,
            }
        );
        await AssertGoalsAsync("""{"targetMinor":1,"dueOn":null}""");

        await RemoveAsync();
        await AssertGoalsAsync("null");
        await RemoveAsync();
    }

    [Fact]
    public async Task Show_A_Goal_When_Nothing_Is_Saved_In_Its_Currency_Yet()
    {
        await AddAsync(November with { Amount = 20_000 });

        await SetAsync(
            new
            {
                category = Car,
                currency = "USD",
                targetMinor = 900,
                dueOn = (string?)null,
            }
        );

        Assert.Equal([$"{Car} UAH 20000 20000 0", $"{Car} USD 0 0 0"], await MoneyAsync());
        await AssertGoalsAsync("null", """{"targetMinor":900,"dueOn":null}""");
    }

    [Fact]
    public async Task Answer_404_When_The_Saving_Is_Of_Another_User()
    {
        await (November with { Amount = 4_000 }).AddAsync(Test.Database, Bob.Id);

        var answer = await SetAsync(
            new
            {
                category = Car,
                currency = "UAH",
                targetMinor = 1,
                dueOn = (string?)null,
            }
        );

        AssertRefused(answer, HttpStatusCode.NotFound, "category_missing");
        Assert.Empty(await Test.Database.QueryAsync("SELECT id FROM savings_goals", row => row.Number("id")));
    }

    [Theory]
    [InlineData("""{"category":"ZZ-food","currency":"UAH","targetMinor":5,"dueOn":null}""", "category_not_savings")]
    [InlineData("""{"category":"savings:ZZ-car","currency":"UAH","targetMinor":0,"dueOn":null}""", "request_invalid")]
    [InlineData("""{"category":"savings:ZZ-car","currency":"UAH","targetMinor":5}""", "request_invalid")]
    [InlineData("""{"category":"savings:ZZ-car","currency":"UAH","targetMinor":5,"dueOn":"soon"}""", "request_invalid")]
    [InlineData("""{"category":"savings:ZZ-car","currency":"UAH","targetMinor":5,"dueOn":"2027-02-30"}""", "not_a_day")]
    [InlineData("""{"category":"savings:ZZ-car","currency":"ZZZ","targetMinor":5,"dueOn":null}""", "currency_unknown")]
    public async Task Refuse_A_Goal_When_A_Rule_Is_Broken(string body, string reason)
    {
        await AddAsync(
            November with
            {
                Amount = 4_000,
            },
            November with
            {
                Direction = "spend",
                Category = "ZZ-food",
                Amount = 4_000,
            }
        );

        AssertRefused(await SetAsync(TestApp.Json(body)), HttpStatusCode.BadRequest, reason);
    }

    private Task<TestAnswer> SetAsync(object body) => AsAlice.SendAsync("PUT", Goals, body);

    private async Task RemoveAsync()
    {
        var answer = await AsAlice.SendAsync("DELETE", $"{Goals}?category=savings:ZZ-car&currency=UAH");

        Assert.Equal((HttpStatusCode.NoContent, ""), (answer.Status, answer.Text));
    }

    private async Task AssertGoalsAsync(params string[] goals)
    {
        var body = System.Text.Json.JsonElement.Parse(await ReadAsync());

        Assert.Equal(
            goals,
            body.GetProperty("items").EnumerateArray().Select(line => line.GetProperty("goal").GetRawText())
        );
    }
}
