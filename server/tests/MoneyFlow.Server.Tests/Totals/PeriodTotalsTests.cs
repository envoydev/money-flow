using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Totals;

public sealed class PeriodTotalsTests(TestDatabase test) : TwoUsersTest(test)
{
    private static readonly RecordSeed October = new(null, 0) { Start = "2026-10-16", End = "2026-11-15" };

    [Fact]
    public async Task Sum_The_Latest_Periods_Oldest_First_When_There_Are_More()
    {
        RecordSeed[] seeds =
        [
            October with
            {
                Direction = "income",
                Amount = 1,
                Start = "2026-09-16",
                End = "2026-10-16",
            },
            October with
            {
                Direction = "income",
                Amount = 5_000,
            },
            October with
            {
                Amount = 800,
            },
            October with
            {
                Amount = -100,
            },
            October with
            {
                Amount = 60,
                Counted = false,
            },
            October with
            {
                Direction = "transfer",
                Amount = 400,
                Category = "savings:ZZ",
            },
            October with
            {
                Direction = "transfer",
                Amount = -30,
                Category = "savings:ZZ",
            },
            October with
            {
                Direction = "carry_over",
                Amount = 90,
            },
            October with
            {
                Amount = 7,
                Currency = "USD",
            },
            October with
            {
                Amount = 20,
                Start = "2026-11-16",
                End = "2026-12-16",
            },
            October with
            {
                Amount = 9_999,
                Start = "2026-12-16",
                End = "2027-01-15",
            },
        ];
        foreach (var seed in seeds)
        {
            await seed.AddAsync(Test.Database, Alice.Id);
        }

        await (October with { Amount = 555, Start = "2026-11-16", End = "2026-12-16" }).AddAsync(Test.Database, Bob.Id);

        var answer = await AsAlice.SendAsync("GET", "/api/totals/periods?end=2026-11-16&count=2");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal(
            """
            {"items":[{"start":"2026-10-16","end":"2026-11-15","totals":[{"currency":"UAH","incomeMinor":5000,"spendMinor":700,"savedMinor":400,"takenMinor":30,"setAsideMinor":0,"carriedMinor":90,"plannedMinor":0},{"currency":"USD","incomeMinor":0,"spendMinor":7,"savedMinor":0,"takenMinor":0,"setAsideMinor":0,"carriedMinor":0,"plannedMinor":0}]},{"start":"2026-11-16","end":"2026-12-16","totals":[{"currency":"UAH","incomeMinor":0,"spendMinor":20,"savedMinor":0,"takenMinor":0,"setAsideMinor":0,"carriedMinor":0,"plannedMinor":0}]}]}
            """,
            answer.Text
        );
    }

    [Theory]
    [InlineData("", "request_invalid")]
    [InlineData("?end=2026-11-16", "request_invalid")]
    [InlineData("?end=2026-02-30&count=2", "not_a_day")]
    [InlineData("?end=2026-11-16&count=0", "request_invalid")]
    [InlineData("?end=2026-11-16&count=02", "request_invalid")]
    [InlineData("?end=2026-11-16&count=25", "request_invalid")]
    public async Task Refuse_The_Query_When_A_Value_Is_Wrong(string query, string reason) =>
        AssertRefused(await AsAlice.SendAsync("GET", $"/api/totals/periods{query}"), HttpStatusCode.BadRequest, reason);
}
