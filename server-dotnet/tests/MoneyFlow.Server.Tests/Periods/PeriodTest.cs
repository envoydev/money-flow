using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Periods;

/// <summary>Reads the periods of two invented users.</summary>
public abstract class PeriodTest(TestDatabase test) : TwoUsersTest(test)
{
    protected const string Day = "2026-11-20";

    private protected Task<long> AddAsync(RecordSeed seed, TestUser? owner = null) =>
        seed.AddAsync(Test.Database, (owner ?? Alice).Id);

    private protected async Task<string> ReadAsync(string path)
    {
        var answer = await AsAlice.SendAsync("GET", path);
        Assert.Equal(HttpStatusCode.OK, answer.Status);

        return answer.Text;
    }

    private protected Task<int> AddBalanceAsync(string kind, string label, long amount, TestUser? owner = null) =>
        Test.Database.ExecuteAsync(
            """
            INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
            VALUES ($1, '2026-11-16', '2026-12-15', $2, $3, $4, 'UAH')
            """,
            (owner ?? Alice).Id,
            kind,
            label,
            amount
        );
}
