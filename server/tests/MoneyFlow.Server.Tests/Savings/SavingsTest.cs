using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Savings;

/// <summary>Reads the savings of an invented user.</summary>
public abstract class SavingsTest(TestDatabase test) : TwoUsersTest(test)
{
    protected const string Car = "savings:ZZ-car";
    protected const string Cafe = "pot:ZZ-cafe";
    protected const string Goals = "/api/savings/goals";

    private protected static readonly RecordSeed November = new(null, 0, "transfer", Car);

    private protected static readonly RecordSeed October = November with { Start = "2026-10-16", End = "2026-11-15" };

    private protected async Task AddAsync(params RecordSeed[] seeds)
    {
        foreach (var seed in seeds)
        {
            await seed.AddAsync(Test.Database, Alice.Id);
        }
    }

    private protected async Task<string> ReadAsync(string period = "2026-11-16")
    {
        var answer = await AsAlice.SendAsync("GET", $"/api/savings?period={period}");
        Assert.Equal(HttpStatusCode.OK, answer.Status);

        return answer.Text;
    }

    /// <summary>What each line says of its money: currency, saved, came in, went out.</summary>
    private protected async Task<IReadOnlyList<string>> MoneyAsync(string period = "2026-11-16") =>
        [
            .. JsonElement
                .Parse(await ReadAsync(period))
                .GetProperty("items")
                .EnumerateArray()
                .Select(line =>
                    string.Join(
                        ' ',
                        line.GetProperty("category"),
                        line.GetProperty("currency"),
                        line.GetProperty("savedMinor").GetRawText(),
                        line.GetProperty("depositsMinor"),
                        line.GetProperty("withdrawalsMinor")
                    )
                ),
        ];
}
