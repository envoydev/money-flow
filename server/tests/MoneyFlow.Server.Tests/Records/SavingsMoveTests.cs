using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>A savings move and the account that its money comes from.</summary>
public sealed class SavingsMoveTests(TestDatabase test) : RecordsTest(test)
{
    private const string Car = "savings:Car";

    [Fact]
    public async Task Name_The_Account_And_Give_The_Money_Back_When_Deleted()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        await CreateAsync(
            new
            {
                direction = "income",
                amountMinor = 10000,
                storageId = bank,
            }
        );

        var id = await IdOfAsync(PutIn(bank));

        Assert.Equal(7000, await BalanceOfAsync(bank));
        await AsAlice.SendAsync("DELETE", $"{Records}/{id}");
        Assert.Equal(10000, await BalanceOfAsync(bank));
    }

    [Fact]
    public async Task Count_The_Same_In_The_Savings_With_And_Without_An_Account()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        await CreateAsync(PutIn(null));
        await CreateAsync(PutIn(bank));

        var totals = (await ReadAsync("summary")).GetProperty("totals");

        Assert.Equal(6000, Assert.Single(totals.EnumerateArray()).GetProperty("savedMinor").GetInt64());
    }

    [Fact]
    public async Task Keep_The_Balances_Of_The_Two_Legs_Of_A_Move()
    {
        var (from, into) = await MoveLegsAsync();

        var out_ = (await GetOneAsync(from)).GetProperty("storageId").GetInt64();
        var in_ = (await GetOneAsync(into)).GetProperty("storageId").GetInt64();

        Assert.Equal(-100, await BalanceOfAsync(out_));
        Assert.Equal(100, await BalanceOfAsync(in_));
    }

    [Fact]
    public async Task Refuse_An_Account_On_A_New_Category_That_Is_No_Saving_And_Store_No_Category()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");

        var answer = await CreateAsync(PutIn(bank, "pot:ZZ-new"));

        AssertRefused(answer, HttpStatusCode.BadRequest, "storage_needs_direction");
        Assert.Empty(await Test.Database.QueryAsync("SELECT id FROM categories WHERE name = 'pot:ZZ-new'", _ => 1));
    }

    [Fact]
    public async Task Refuse_An_Account_On_A_Transfer_That_Is_In_No_Savings()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");

        var answer = await CreateAsync(PutIn(bank, "daily"));

        AssertRefused(answer, HttpStatusCode.BadRequest, "storage_needs_direction");
    }

    [Fact]
    public async Task Refuse_To_Take_A_Move_With_An_Account_Out_Of_The_Savings()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var id = await IdOfAsync(PutIn(bank));

        var answer = await PatchAsync(id, new { category = "daily", labels = Array.Empty<string>() });

        Assert.Equal("storage_needs_direction", answer.Reason);
        Assert.Equal(
            $$"""{"category":"savings:Car","storageId":{{bank}}}""",
            Pick(await GetOneAsync(id), "category", "storageId")
        );
    }

    private static object PutIn(long? storageId, string category = Car) =>
        storageId is null
            ? new
            {
                direction = "transfer",
                category,
                amountMinor = 3000,
            }
            : new
            {
                direction = "transfer",
                category,
                amountMinor = 3000,
                storageId,
            };
}
