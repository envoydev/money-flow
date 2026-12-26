using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Totals;

public sealed class YearTotalsTests(TestDatabase test) : TwoUsersTest(test)
{
    [Fact]
    public async Task Sum_Each_Month_And_The_Year_When_There_Are_Two_Currencies()
    {
        await AddAsync("2026-01-05", "income", 1_000_000);
        await AddAsync("2026-01-06", "spend", 25_000);
        await AddAsync("2026-01-07", "income", 50_000, "USD");
        await AddAsync("2026-03-02", "spend", 30_000);
        await AddAsync("2026-03-03", "spend", -5_000);
        await AddAsync("2026-03-04", "transfer", -70_000);
        await AddAsync("2026-03-05", "planned", 90_000);
        await AddAsync("2026-03-06", "carry_over", 11_000);
        await AddAsync("2025-12-31", "income", 777);
        await AddAsync("2027-01-01", "income", 888);
        await Seed("2026-01-05", "income", 999).AddAsync(Test.Database, Bob.Id);

        Assert.Equal(
            """
            {"year":2026,"months":[{"month":"2026-01","totals":[{"currency":"UAH","incomeMinor":1000000,"spendMinor":25000},{"currency":"USD","incomeMinor":50000,"spendMinor":0}]},{"month":"2026-03","totals":[{"currency":"UAH","incomeMinor":0,"spendMinor":25000}]}],"totals":[{"currency":"UAH","incomeMinor":1000000,"spendMinor":50000},{"currency":"USD","incomeMinor":50000,"spendMinor":0}]}
            """,
            await ReadAsync("?year=2026")
        );
    }

    [Fact]
    public async Task List_A_Month_With_Zero_When_None_Of_Its_Records_Is_Counted()
    {
        await AddAsync("2026-01-06", "spend", 25_000);
        await (Seed("2026-01-07", "spend", 4_000) with { Counted = false }).AddAsync(Test.Database, Alice.Id);
        await (Seed("2026-02-07", "spend", 700) with { Counted = false }).AddAsync(Test.Database, Alice.Id);
        await (Seed("2026-02-08", "income", 900) with { Counted = false }).AddAsync(Test.Database, Alice.Id);

        Assert.Equal(
            """
            {"year":2026,"months":[{"month":"2026-01","totals":[{"currency":"UAH","incomeMinor":0,"spendMinor":25000}]},{"month":"2026-02","totals":[{"currency":"UAH","incomeMinor":0,"spendMinor":0}]}],"totals":[{"currency":"UAH","incomeMinor":0,"spendMinor":25000}]}
            """,
            await ReadAsync("?year=2026")
        );
    }

    [Fact]
    public async Task Answer_Empty_Lists_When_The_Year_Has_No_Records() =>
        Assert.Equal("""{"year":2030,"months":[],"totals":[]}""", await ReadAsync("?year=2030"));

    [Theory]
    [InlineData("")]
    [InlineData("?year=26")]
    [InlineData("?year=20266")]
    [InlineData("?year=abc")]
    [InlineData("?year=2026&x=1")]
    public async Task Refuse_The_Query_When_Its_Shape_Is_Wrong(string query) =>
        AssertRefused(
            await AsAlice.SendAsync("GET", $"/api/totals{query}"),
            HttpStatusCode.BadRequest,
            "request_invalid"
        );

    [Theory]
    [InlineData("0000")]
    [InlineData("9999")]
    public async Task Name_The_Largest_Year_When_The_Year_Is_Out_Of_Range(string year)
    {
        var answer = await AsAlice.SendAsync("GET", $"/api/totals?year={year}");

        AssertRefused(answer, HttpStatusCode.BadRequest, "year_range");
        Assert.Contains(
            """
            "params":{"max":9998}
            """,
            answer.Text,
            StringComparison.Ordinal
        );
    }

    private static RecordSeed Seed(string day, string direction, long amount) =>
        new(day, amount, direction) { Start = day, End = day };

    private Task<long> AddAsync(string day, string direction, long amount, string currency = "UAH") =>
        (Seed(day, direction, amount) with { Currency = currency }).AddAsync(Test.Database, Alice.Id);

    private async Task<string> ReadAsync(string query)
    {
        var answer = await AsAlice.SendAsync("GET", $"/api/totals{query}");
        Assert.Equal(HttpStatusCode.OK, answer.Status);

        return answer.Text;
    }
}
