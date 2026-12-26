using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Budget;

/// <summary>Plans the money of an invented user.</summary>
public abstract class BudgetTest(TestDatabase test) : TwoUsersTest(test)
{
    protected const string December = """
        "period":{"start":"2026-12-16","end":"2027-01-15"}
        """;

    private protected static readonly RecordSeed Spend = new("2026-12-16", 0, Category: "ZZ-Car")
    {
        Start = "2026-12-16",
        End = "2027-01-15",
    };

    private protected static readonly Plan CarPlan = new("2026-12", "ZZ-Car", "UAH", 50_000);

    private protected Task<long> AddAsync(RecordSeed seed) => seed.AddAsync(Test.Database, Alice.Id);

    private protected Task<TestAnswer> SetAsync(Plan plan, TestSession? session = null) =>
        (session ?? AsAlice).SendAsync(
            "PUT",
            "/api/budget/plans",
            new
            {
                month = plan.Month,
                category = plan.Category,
                currency = plan.Currency,
                amountMinor = plan.AmountMinor,
            }
        );

    private protected async Task<string> ReadAsync(string query)
    {
        var answer = await AsAlice.SendAsync("GET", $"/api/budget{query}");
        Assert.Equal(HttpStatusCode.OK, answer.Status);

        return answer.Text;
    }

    /// <summary>Writes the JSON of a line of a category of the user's own.</summary>
    private protected static string Line(string category, string currency, long? planned, long spent) =>
        $$"""
            {"category":"{{category}}","categoryKind":"custom","currency":"{{currency}}","plannedMinor":{{planned?.ToString(
                System.Globalization.CultureInfo.InvariantCulture
            ) ?? "null"}},"spentMinor":{{spent}}}
            """;

    private protected sealed record Plan(string Month, string Category, string Currency, long AmountMinor);
}
