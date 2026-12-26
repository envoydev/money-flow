using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Storages;

public sealed class StorageBalanceTests(TestDatabase test) : StorageTest(test)
{
    [Fact]
    public async Task Keep_The_Bank_Amount_When_A_Record_Is_On_Its_Own_Day()
    {
        await OpenWithThreeSpendsAsync(10_000, "2026-03-09", fromBank: true);

        Assert.Equal("UAH 9300 2026-03-09 bank", await BalancesAsync());
    }

    [Fact]
    public async Task Take_The_Records_Of_The_Day_Off_When_The_User_Counted_The_Money()
    {
        await OpenWithThreeSpendsAsync(10_000, "2026-03-10", fromBank: false);

        Assert.Equal("UAH 9300 2026-03-10 user", await BalancesAsync());
    }

    [Fact]
    public async Task Take_All_Records_Off_When_The_Amount_Has_No_Day()
    {
        await OpenWithThreeSpendsAsync(10_000, null, fromBank: false);

        Assert.Equal("UAH 8300 - user", await BalancesAsync("2026-03-09"));
    }

    [Fact]
    public async Task Count_A_Bill_On_The_Day_It_Was_Paid_When_It_Was_Due_Before()
    {
        var card = await AddStorageAsync("ZZ-card");
        await OpenAsync(card, "UAH", 10_000, "2026-03-09", fromBank: true);
        await SpendAsync(card, 700, "2026-03-09", paidOn: "2026-03-11");

        Assert.Equal("UAH 10000 2026-03-09 bank", await BalancesAsync("2026-03-10"));
        Assert.Equal("UAH 9300 2026-03-09 bank", await BalancesAsync("2026-03-11"));
    }

    [Fact]
    public async Task Let_A_Record_Wait_When_Its_Day_Is_Later()
    {
        await OpenWithThreeSpendsAsync(10_000, "2026-03-09", fromBank: true);

        Assert.Equal("UAH 9500 2026-03-09 bank", await BalancesAsync("2026-03-10"));
    }

    [Fact]
    public async Task Keep_The_Day_Of_Each_Currency_When_A_Balance_Is_Zero()
    {
        var card = await AddStorageAsync("ZZ-card");
        await OpenAsync(card, "UAH", 0, "2026-03-09", fromBank: true);
        await OpenAsync(card, "USD", 300, "2026-03-05", fromBank: false);

        Assert.Equal("UAH 0 2026-03-09 bank, USD 300 2026-03-05 user", await BalancesAsync());
    }

    [Theory]
    [InlineData("bank", "2026-03-09")]
    [InlineData("guess", "2026-03-09")]
    [InlineData("chosen", "2026-03-09")]
    [InlineData("bank", null)]
    [InlineData("guess", null)]
    [InlineData("chosen", null)]
    public async Task Move_Nothing_When_The_Account_Was_Named_Later(string basis, string? asOf)
    {
        var card = await AddStorageAsync("ZZ-card");
        await OpenAsync(card, "UAH", 10_000, asOf, fromBank: asOf is not null);
        await SpendAsync(card, 5000, "2026-03-11", basis: basis);
        await SpendAsync(card, 1000, "2026-03-11");

        Assert.StartsWith("UAH 9000 ", await BalancesAsync(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("2026-02-30", "not_a_day")]
    [InlineData("2026-2-3", "request_invalid")]
    public async Task Refuse_When_The_Day_Is_None(string today, string reason) =>
        AssertRefused(await AsAlice.SendAsync("GET", $"{Path}?today={today}"), HttpStatusCode.BadRequest, reason);

    [Fact]
    public async Task Sum_The_Opening_The_Records_And_The_Moves_When_It_Lists()
    {
        var bank = await AddStorageAsync("Bank", 100_000);
        await AddAsync(bank, "income", 50_000);
        await AddAsync(bank, "spend", 20_000);
        await AddAsync(bank, "spend", -1000);
        await AddLegAsync(bank, -30_000);
        await AddLegAsync(bank, 2400, "USD");

        Assert.Equal("UAH 101000 - user, USD 2400 - user", await BalancesAsync());
    }

    [Fact]
    public async Task Count_A_Record_In_The_Balance_When_It_Is_Not_In_The_Totals()
    {
        var bank = await AddStorageAsync("Bank", 100_000);
        await AddAsync(bank, "spend", 20_000);
        await AddAsync(bank, "spend", 5000, counted: false);

        Assert.Equal("UAH 75000 - user", await BalancesAsync());
    }

    [Fact]
    public async Task Take_Money_Off_The_Account_When_It_Goes_Into_Savings()
    {
        var bank = await AddStorageAsync("Bank", 10_000);
        await AddAsync(bank, "transfer", 3000, counted: false);
        Assert.Equal("UAH 7000 - user", await BalancesAsync());

        await AddAsync(bank, "transfer", -1000, counted: false);
        Assert.Equal("UAH 8000 - user", await BalancesAsync());
    }

    private async Task OpenWithThreeSpendsAsync(long amount, string? asOf, bool fromBank)
    {
        var card = await AddStorageAsync("ZZ-card");
        await OpenAsync(card, "UAH", amount, asOf, fromBank);
        await SpendAsync(card, 1000, "2026-03-09");
        await SpendAsync(card, 500, "2026-03-10");
        await SpendAsync(card, 200, "2026-03-11");
    }

    private Task<int> OpenAsync(long storageId, string currency, long amount, string? asOf, bool fromBank) =>
        Test.Database.ExecuteAsync(
            """
            INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
            VALUES ($1, $2, $3, $4, $5, $6)
            """,
            Alice.Id,
            storageId,
            currency,
            amount,
            asOf,
            fromBank
        );

    private Task<long> AddAsync(long storageId, string direction, long amount, bool counted = true) =>
        InsertAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency,
                                 direction, storage_id, counted)
            VALUES ($1, '2026-03-01', '2026-03-01', '2026-03-01', $2, 'UAH', $3, $4, $5) RETURNING id
            """,
            Alice.Id,
            amount,
            direction,
            storageId,
            counted
        );
}
