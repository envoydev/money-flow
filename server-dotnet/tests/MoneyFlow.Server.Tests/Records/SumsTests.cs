using MoneyFlow.Server.Records;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The sums of money spent from a saving.</summary>
public sealed class SumsTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private const string Saving = "savings:ZZ";
    private static readonly RecordSeed Food = new("2026-11-20", 3_000, Category: "ZZ-food");
    private long _userId;

    public async ValueTask InitializeAsync()
    {
        await test.ClearUsersAsync();
        _userId = (await TestUsers.AddAsync(test.Database, "alice")).Id;
        await test.Database.ExecuteAsync("INSERT INTO categories (user_id, name) VALUES ($1, $2)", _userId, Saving);
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task Keep_What_Is_Left_When_A_Saving_Paid_The_Spend()
    {
        await AddAsync(Food with { PaidFrom = Saving });

        var sums = await SumAsync();

        Assert.Equal((3_000, 3_000), (sums.SpendMinor, sums.TakenMinor));
    }

    [Fact]
    public async Task Lower_Both_Sums_When_A_Shop_Gives_Money_Back()
    {
        await AddAsync(new RecordSeed("2026-11-20", -500, "transfer", Saving));
        await AddAsync(Food with { Category = Saving, PaidFrom = Saving });
        await AddAsync(Food with { Amount = -1_000, PaidFrom = Saving });

        var sums = await SumAsync();

        Assert.Equal((2_000, 2_500, 0), (sums.SpendMinor, sums.TakenMinor, sums.SavedMinor));
    }

    [Fact]
    public async Task Take_Nothing_When_The_Spend_Is_Not_Counted_Or_Has_No_Saving()
    {
        await AddAsync(Food with { PaidFrom = Saving, Counted = false });
        await AddAsync(Food with { Amount = 700 });

        var sums = await SumAsync();

        Assert.Equal((700, 0), (sums.SpendMinor, sums.TakenMinor));
    }

    [Fact]
    public async Task Count_The_Same_When_The_Sums_Are_By_Label()
    {
        await AddAsync(Food with { PaidFrom = Saving, Labels = ["ZZ-tea"] });

        var line = Assert.Single(await new SumsStore(test.Database).SumByLabelAsync(_userId, new RecordFilter()));

        Assert.Equal(("ZZ-tea", 3_000, 3_000), (line.Label, line.SpendMinor, line.TakenMinor));
    }

    private Task<long> AddAsync(RecordSeed seed) => seed.AddAsync(test.Database, _userId);

    private async Task<CurrencySums> SumAsync() =>
        (await new SumsStore(test.Database).SumAsync(_userId, new RecordFilter())).Totals[0];
}
