using MoneyFlow.Server.Bills;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class PaidFromAccountsTests(TestDatabase test) : PaidFromTest(test)
{
    [Fact]
    public async Task Give_Each_Spend_Its_Account_And_Make_None_Twice_When_It_Runs_Again()
    {
        Assert.Equal(new PaidFromCounts(1, 1, 0, 0, 0), (await LoadAsync(WithCard())).PaidFrom);
        var made = await StoragesAsync();
        var again = await LoadAsync(WithCard());

        Assert.Equal(new PaidFromCounts(1, 1, 0, 0, 0), again.PaidFrom);
        Assert.Equal(0, again.Accounts.MatchedByName);
        await AssertPaidAsync(First, CardName, "bank");
        await AssertPaidAsync(Second, WalletName, "guess");
        Assert.Equal(
            [(CardName, "bank_account"), (WalletName, "wallet")],
            made.Select(storage => (storage.Name, storage.Kind))
        );
        Assert.Equal(made.Select(storage => storage.Id), (await StoragesAsync()).Select(storage => storage.Id));
    }

    [Fact]
    public async Task Name_No_Account_When_The_Bank_Knows_None_Or_The_Record_Is_An_Income()
    {
        var fixture = new ExtractionFixture();
        fixture.PayWith((First, null, null), (Second, null, null));

        Assert.Equal(new PaidFromCounts(0, 0, 0, 0, 2), (await LoadAsync(fixture)).PaidFrom);
        await AssertPaidAsync(First, null, null);
        await AssertPaidAsync(Third, null, null);
    }

    [Fact]
    public async Task Archive_An_Account_When_It_Is_Closed_At_The_Bank()
    {
        var fixture = WithCard();
        fixture.PaidFrom!["accounts"]![0]!["closed"] = true;

        await LoadAsync(fixture);

        Assert.Equal([CardName], (await StoragesAsync()).Where(one => one.Archived).Select(one => one.Name));
    }

    [Fact]
    public async Task Find_An_Account_Again_When_The_User_Renamed_It()
    {
        await LoadAsync(WithCard());
        await Database.ExecuteAsync("UPDATE storages SET name = 'ZZ-renamed' WHERE name = $1", CardName);

        await LoadAsync(WithCard());

        await AssertPaidAsync(First, "ZZ-renamed", "bank");
        Assert.Equal(2, (await StoragesAsync()).Count);
    }

    [Fact]
    public async Task Take_Over_An_Account_When_It_Has_The_Name_In_Another_Case()
    {
        var card = await AddStorageAsync("zz-CARD");
        await AddStorageAsync("ZZ-card", "other");
        await Database.ExecuteAsync(
            "INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES ($1, $2, 'UAH', 700)",
            Alice.Id,
            card
        );

        Assert.Equal(1, (await LoadAsync(WithCard())).Accounts.MatchedByName);
        await AssertPaidAsync(First, "zz-CARD", "bank");
        Assert.Equal(700, await AmountAsync("zz-CARD"));
        Assert.Equal(0, (await LoadAsync(WithCard())).Accounts.MatchedByName);
    }

    [Fact]
    public async Task Leave_The_Account_Of_Another_User_Alone_When_It_Has_The_Same_Name()
    {
        await Database.ExecuteAsync(
            "INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'bank_account')",
            Bob.Id,
            CardName
        );
        await AddStorageAsync(CardName);

        Assert.Equal(1, (await LoadAsync(WithCard())).Accounts.MatchedByName);
        Assert.Equal(1, await CountAsync($"storages WHERE user_id = {Bob.Id} AND bank_key IS NULL"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Keep_The_Word_Of_The_User_When_It_Runs_Again(bool withFile)
    {
        await LoadAsync(WithCard());
        await ChooseAsync(First, await AddStorageAsync("ZZ-mine"));
        await ChooseAsync(Second, null);

        var counts = await LoadAsync(withFile ? WithCard() : null);

        Assert.Equal(new PaidFromCounts(0, 0, 1, 0, 1), counts.PaidFrom);
        Assert.Empty(counts.LostMarks);
        await AssertPaidAsync(First, "ZZ-mine", "chosen");
        await AssertPaidAsync(Second, null, "cleared");
    }

    [Fact]
    public async Task Drop_The_Word_Of_The_User_When_The_Sheet_Moves_The_Spend_Into_A_Saving()
    {
        await LoadAsync(WithCard());
        await ChooseAsync(First, await AddStorageAsync("ZZ-mine"));

        await LoadAsync(WithCard("""{"category":"savings:ZZ-Car"}"""));

        await AssertPaidAsync(First, null, null);
        Assert.Equal("savings:ZZ-Car", (await RecordOfAsync(First)).Saving);
    }

    [Fact]
    public async Task Drop_The_Word_Of_The_User_When_The_Sheet_Now_Plans_The_Bill()
    {
        await LoadAsync(WithFirst("""{"direction":"planned"}"""));
        await PayAsync((await RecordOfAsync(First)).Id, new Payment("2026-03-21", null, null));
        await LoadAsync(WithCard());
        await ChooseAsync(First, await AddStorageAsync("ZZ-mine"));

        await LoadAsync(WithFirst("""{"direction":"planned"}"""));

        Assert.Equal(("planned", null, null), (await RecordOfAsync(First)).Payment);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("ZZ-mine")]
    public async Task Keep_The_Payment_Of_A_Bill_When_The_User_Paid_It_In_The_App(string? account)
    {
        var fixture = WithFirst("""{"direction":"planned"}""");
        fixture.PayWith();
        await LoadAsync(fixture);
        long? storage = account is null ? null : await AddStorageAsync(account);
        await PayAsync((await RecordOfAsync(First)).Id, new Payment("2026-03-21", storage, null));

        await LoadAsync(fixture);

        Assert.Equal(("spend", "2026-03-21", account), (await RecordOfAsync(First)).Payment);
        Assert.Null((await RecordOfAsync(First)).Basis);
    }

    [Fact]
    public async Task Name_The_Account_Of_A_Record_When_It_Came_From_The_Bank()
    {
        var fromBank = await AddAppSpendAsync("zz-ref");
        var typed = await AddAppSpendAsync();

        await LoadAsync(WithBankRow(Card, "bank"));

        Assert.Equal("ZZ-Card bank", await AppAccountAsync(fromBank));
        Assert.Equal("- -", await AppAccountAsync(typed));
    }

    [Fact]
    public async Task Write_A_Bank_Record_Only_When_Something_About_It_Changed()
    {
        var id = await AddAppSpendAsync("zz-ref");
        await LoadAsync(WithBankRow(Card, "bank"));
        var version = await VersionAsync();

        await LoadAsync(WithBankRow(Card, "bank"));
        Assert.Equal(version, await VersionAsync());
        await LoadAsync(WithBankRow("cash", "chosen"));

        Assert.Equal("ZZ-Wallet chosen", await AppAccountAsync(id));
        Assert.Equal(version + 1, await VersionAsync());

        async Task<long> VersionAsync() =>
            Assert.Single(
                await Database.QueryAsync("SELECT version FROM records WHERE id = $1", row => row.Number("version"), id)
            );
    }

    [Theory]
    [InlineData("chosen")]
    [InlineData("cleared")]
    public async Task Leave_A_Bank_Record_Alone_When_The_User_Named_Its_Account(string basis)
    {
        var id = await AddAppSpendAsync("zz-ref");
        long? mine = basis == "chosen" ? await AddStorageAsync("ZZ-mine") : null;
        await Database.ExecuteAsync(
            "UPDATE records SET storage_id = $2, storage_basis = $3 WHERE id = $1",
            id,
            mine,
            basis
        );

        await LoadAsync(WithBankRow(Card, "bank"));

        Assert.Equal(basis == "chosen" ? "ZZ-mine chosen" : "- cleared", await AppAccountAsync(id));
    }

    private static ExtractionFixture WithBankRow(string account, string basis)
    {
        var fixture = WithCard();
        fixture.PaidFrom!["bankRows"]!
            .AsArray()
            .Add(ExtractionFixture.Object($$"""{"bankRef":"zz-ref","account":"{{account}}","basis":"{{basis}}"}"""));

        return fixture;
    }

    private async Task AssertPaidAsync(string extractId, string? account, string? basis)
    {
        var record = await RecordOfAsync(extractId);

        Assert.Equal((account, basis), (record.Payment.Account, record.Basis));
    }
}
