using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Storages;

/// <summary>Adds accounts, records and moves of invented money.</summary>
public abstract class StorageTest(TestDatabase test) : TwoUsersTest(test)
{
    protected const string Path = "/api/storages";

    private protected Task<TestAnswer> CreateAsync(object body, TestSession? who = null) =>
        (who ?? AsAlice).SendAsync("POST", Path, body);

    private protected async Task<long> AddStorageAsync(string name, long? uah = null)
    {
        object[] openings = uah is null ? [] : [new { currency = "UAH", amountMinor = uah }];
        var body = new
        {
            name,
            kind = "bank_account",
            openings,
        };

        return BodyOf(await CreateAsync(body), HttpStatusCode.Created).GetProperty("id").GetInt64();
    }

    /// <summary>Gives the list of accounts as the JSON text of its items.</summary>
    private protected async Task<string> ListAsync(TestSession? who = null, string? today = null)
    {
        var answer = await (who ?? AsAlice).SendAsync("GET", today is null ? Path : $"{Path}?today={today}");

        return BodyOf(answer, HttpStatusCode.OK).GetProperty("items").GetRawText();
    }

    /// <summary>Gives the balances of the only account, for example `UAH 9300 2026-03-09 bank`.</summary>
    private protected async Task<string> BalancesAsync(string? today = null)
    {
        var answer = await AsAlice.SendAsync("GET", today is null ? Path : $"{Path}?today={today}");
        var storage = Assert.Single(BodyOf(answer, HttpStatusCode.OK).GetProperty("items").EnumerateArray());
        var balances = storage
            .GetProperty("balances")
            .EnumerateArray()
            .Select(balance =>
                $"{balance.GetProperty("currency")} {balance.GetProperty("amountMinor")} "
                + $"{balance.GetProperty("asOf").GetString() ?? "-"} "
                + (balance.GetProperty("fromBank").GetBoolean() ? "bank" : "user")
            );

        return string.Join(", ", balances);
    }

    private protected Task<long> SpendAsync(
        long storageId,
        long amount,
        string day = "2026-03-01",
        string? paidOn = null,
        string? basis = null
    ) =>
        InsertAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                                 direction, storage_id, paid_on, storage_basis)
            VALUES ($1, $2, '2026-01-01', '2026-12-31', $3, 'UAH', 'spend', $4, $5, $6)
            RETURNING id
            """,
            Alice.Id,
            day,
            amount,
            storageId,
            paidOn,
            basis
        );

    private protected async Task AddLegAsync(long storageId, long amount, string currency = "UAH")
    {
        var move = await InsertAsync("INSERT INTO moves (user_id) VALUES ($1) RETURNING id", Alice.Id);
        await InsertAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                                 direction, storage_id, counted, move_id)
            VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', $2, $3, 'transfer', $4, FALSE, $5)
            RETURNING id
            """,
            Alice.Id,
            amount,
            currency,
            storageId,
            move
        );
    }
}
