using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Savings;
using MoneyFlow.Server.Storages;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Bills;

/// <summary>Pays the bills of an invented user.</summary>
public abstract class BillTest(TestDatabase test) : TwoUsersTest(test)
{
    protected const string Period = "2026-11-16";

    private protected static readonly RecordSeed Planned = new("2026-12-01", 500, "planned", "mandatory");

    private static readonly string[] Shown = ["status", "paidOn", "direction", "storageId", "saving", "occurredOn"];

    private protected Task<long> AddAsync(RecordSeed seed, TestUser? owner = null) =>
        seed.AddAsync(Test.Database, (owner ?? Alice).Id);

    private protected Task<long> AddAccountAsync(TestUser owner) =>
        InsertAsync(
            "INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-bank', 'bank_account') RETURNING id",
            owner.Id
        );

    private protected Task<long> AddSavingAsync(TestUser owner, string name) =>
        InsertAsync("INSERT INTO categories (user_id, name) VALUES ($1, $2) RETURNING id", owner.Id, name);

    private protected async Task<IReadOnlyList<JsonElement>> ListAsync(string today = "2026-12-01") =>
        [
            .. BodyOf(await AsAlice.SendAsync("GET", $"/api/bills?period={Period}&today={today}"), HttpStatusCode.OK)
                .GetProperty("items")
                .EnumerateArray(),
        ];

    private protected async Task<IReadOnlyDictionary<long, string?>> StatusesAsync(string today = "2026-12-01") =>
        (await ListAsync(today)).ToDictionary(
            bill => bill.GetProperty("id").GetInt64(),
            bill => bill.GetProperty("status").GetString()
        );

    private protected Task<TestAnswer> PayAsync(long id, object? payment = null) =>
        AsAlice.SendAsync("PUT", $"/api/bills/{id}/paid", payment ?? new { paidOn = "2026-12-02" });

    private protected Task<TestAnswer> UndoAsync(long id) =>
        AsAlice.SendAsync("DELETE", $"/api/bills/{id}/paid?today=2026-12-01");

    /// <summary>The status, the day, the direction, the account and the saving of a bill.</summary>
    private protected static string StateOf(TestAnswer answer)
    {
        var bill = BodyOf(answer, HttpStatusCode.OK);

        return string.Join(
            ' ',
            Shown.Select(name => bill.GetProperty(name).ToString() is { Length: > 0 } text ? text : "-")
        );
    }

    private protected async Task<long> BalanceAsync()
    {
        var account = Assert.Single(await new StorageStore(Test.Database).ListAsync(Alice.Id));

        return account.Balances.Select(balance => balance.AmountMinor).SingleOrDefault();
    }

    private protected async Task<long?> SavedAsync() =>
        (await new SavingsStore(Test.Database).ListAsync(Alice.Id, Period))[0].SavedMinor;
}
