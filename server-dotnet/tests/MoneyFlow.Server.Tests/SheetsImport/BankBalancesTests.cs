using MoneyFlow.Server.Moves;
using MoneyFlow.Server.Storages;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class BankBalancesTests(TestDatabase test) : PaidFromTest(test)
{
    private const string Day = "2026-03-20";
    private const string Counted = "2026-03-18";

    [Fact]
    public async Task Save_The_Balance_Of_The_Bank_When_It_Is_The_First()
    {
        var accounts = (await LoadAsync(WithBalance(50_000, Day))).Accounts;

        Assert.Equal((1, 0), (accounts.BalancesSet, accounts.BalancesKept));
        Assert.Equal([new StorageBalance("UAH", 50_000, Day, true)], (await StorageAsync(CardName)).Balances);
        Assert.Empty((await StorageAsync(WalletName)).Balances);
    }

    [Theory]
    [InlineData(50_000, "2026-03-20", 50_000, 0)]
    [InlineData(40_000, "2026-03-21", 40_000, 1)]
    [InlineData(45_000, "2026-03-20", 45_000, 1)]
    [InlineData(60_000, "2026-03-19", 50_000, 0)]
    public async Task Hold_The_Newest_Balance_When_The_Bank_Gives_Another(
        long amount,
        string asOf,
        long expected,
        int set
    )
    {
        await LoadAsync(WithBalance(50_000, Day));

        var accounts = (await LoadAsync(WithBalance(amount, asOf))).Accounts;

        Assert.Equal((set, 1 - set), (accounts.BalancesSet, accounts.BalancesKept));
        Assert.Equal(expected, await AmountAsync(CardName));
    }

    [Theory]
    [InlineData("2026-03-20", 900)]
    [InlineData("2026-03-19", 50_000)]
    [InlineData(null, 900)]
    public async Task Keep_A_Count_Of_The_User_When_The_Bank_Has_No_Later_Day(string? counted, long expected)
    {
        await LoadAsync(WithCard());
        await Database.ExecuteAsync(
            """
            INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
            VALUES ($1, $2, 'UAH', 900, $3, FALSE)
            """,
            Alice.Id,
            (await StorageAsync(CardName)).Id,
            counted
        );

        await LoadAsync(WithBalance(50_000, Day));

        Assert.Equal(expected, await AmountAsync(CardName));
    }

    [Fact]
    public async Task Go_Down_When_The_User_Types_A_Spend_Of_A_Later_Day()
    {
        await LoadAsync(WithBalance(50_000, Day));
        await Database.ExecuteAsync(
            "UPDATE records SET occurred_on = '2026-03-21', storage_id = $2 WHERE id = $1",
            await AddAppSpendAsync(),
            (await StorageAsync(CardName)).Id
        );

        await LoadAsync(WithBalance(50_000, Day));

        Assert.Equal(45_800, await AmountAsync(CardName));
    }

    [Fact]
    public async Task Make_An_Account_When_It_Paid_Nothing()
    {
        var fixture = WithBalance(50_000, Day);
        fixture.PaidFrom!["accounts"]!
            .AsArray()
            .Add(ExtractionFixture.AnAccount("zz-card-840", "ZZ-Dollars", "bank_account"));
        SetBalance(fixture, 2, """{"currency":"USD","amountMinor":0,"asOf":"2026-03-20"}""");

        Assert.Equal(2, (await LoadAsync(fixture)).Accounts.BalancesSet);
        Assert.Equal([new StorageBalance("USD", 0, Day, true)], (await StorageAsync("ZZ-Dollars")).Balances);
    }

    [Fact]
    public async Task Take_The_Later_Cash_Spends_Off_When_The_Wallet_Was_Counted()
    {
        await LoadAsync(WithCount());

        Assert.Equal([new StorageBalance("UAH", 48_000, Counted, true)], (await StorageAsync(WalletName)).Balances);
    }

    [Fact]
    public async Task Take_A_Spend_For_The_Start_Of_Its_Period_When_It_Has_No_Day()
    {
        await LoadAsync(WithCount("""{"date":null,"period_start":"2026-04-16","period_end":"2026-05-15"}"""));

        Assert.Equal(48_000, await AmountAsync(WalletName));
    }

    [Fact]
    public async Task Go_Down_Once_When_The_User_Types_A_Cash_Spend()
    {
        await LoadAsync(WithCount());
        await InsertAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                                 label, storage_id)
            VALUES ($1, '2026-03-20', '2026-03-16', '2026-04-15', 700, 'UAH', 'spend', 'ZZ-app', $2) RETURNING id
            """,
            Alice.Id,
            (await StorageAsync(WalletName)).Id
        );
        Assert.Equal(47_300, await AmountAsync(WalletName));

        Assert.Equal(1, (await LoadAsync(WithCount())).Accounts.BalancesKept);
        Assert.Equal(47_300, await AmountAsync(WalletName));
    }

    [Fact]
    public async Task Take_No_Spend_Off_When_The_User_Moved_It_To_Another_Account()
    {
        await LoadAsync(WithCount());
        await ChooseAsync(Second, await AddStorageAsync("ZZ-mine"));

        await LoadAsync(WithCount());

        Assert.Equal(50_000, await AmountAsync(WalletName));
    }

    [Theory]
    [InlineData("UAH", "2026-03-25", 48_000)]
    [InlineData("UAH", "2026-03-26", 48_900)]
    [InlineData("USD", "2026-03-20", 48_900)]
    public async Task Count_Moved_Cash_Only_When_The_Bank_Does_Not_Hold_It_Already(
        string currency,
        string day,
        long expected
    )
    {
        var fixture = SetBalance(
            WithCount(),
            0,
            $$"""{"currency":"{{currency}}","amountMinor":90000,"asOf":"2026-03-25"}"""
        );
        await LoadAsync(fixture);
        var (card, wallet) = ((await StorageAsync(CardName)).Id, (await StorageAsync(WalletName)).Id);

        await new MoveStore(Database).CreateAsync(
            Alice.Id,
            new NewMove(day, new MoveSide(card, 900, currency), new MoveSide(wallet, 900, "UAH"))
        );

        Assert.Equal(expected, await AmountAsync(WalletName));
    }

    private static ExtractionFixture WithBalance(long amountMinor, string asOf) =>
        SetBalance(WithCard(), 0, Hryvnias(amountMinor, asOf));

    /// <summary>The wallet had 500.00 on a day; one cash spend is of that day and one of 20.00 is later.</summary>
    private static ExtractionFixture WithCount(string later = "{}")
    {
        var fixture = WithFirst($$"""{"date":"{{Counted}}","amount":"1"}""");
        ExtractionFixture.Change(fixture.Records[1], """{"date":"2026-03-20","amount":"20"}""");
        ExtractionFixture.Change(fixture.Records[1], later);
        fixture.PayWith();

        return SetBalance(fixture, 1, Hryvnias(50_000, Counted));
    }
}
