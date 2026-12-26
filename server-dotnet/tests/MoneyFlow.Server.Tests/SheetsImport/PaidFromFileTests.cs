using System.Text.Json.Nodes;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class PaidFromFileTests
{
    private const string Id = "aaaaaaaaaaaaaaa1";
    private const string Other = "aaaaaaaaaaaaaaa2";
    private const string Again = "run tools.bank.compare again";

    [Fact]
    public async Task Read_The_Account_Of_Each_Spend_When_The_Banks_Were_Compared()
    {
        var paidFrom = (await ReadAsync(WithAccounts())).PaidFrom;

        Assert.NotNull(paidFrom);
        Assert.Equal(
            [
                new BankAccount(
                    "zz-card-980",
                    "ZZ-Card",
                    "bank_account",
                    false,
                    new BankBalance("UAH", -1250, "2026-03-20")
                ),
                new BankAccount("cash", "ZZ-Wallet", "wallet", false, null),
            ],
            paidFrom.Accounts
        );
        Assert.Equal([new PaidSpend(Id, "zz-card-980", "bank"), new PaidSpend(Other, null, null)], paidFrom.Spends);
        Assert.Equal([new PaidBankRow("zz-ref", "cash", "chosen")], paidFrom.BankRows);
    }

    [Fact]
    public async Task Say_Nothing_When_The_Banks_Were_Never_Compared() =>
        Assert.Null((await ReadAsync(new ExtractionFixture())).PaidFrom);

    [Theory]
    [InlineData("""{"amount":"12.50"}""")]
    [InlineData("""{"day":"2026-03-21"}""")]
    [InlineData("""{"note":"ZZ-other"}""")]
    public async Task Refuse_By_Its_Id_When_The_Spend_Changed(string change)
    {
        var fixture = WithAccounts();
        ExtractionFixture.Change(Spends(fixture)[0]!.AsObject(), change);

        Assert.Equal(
            $"paid-from.json {Id}: not a spend of records.jsonl as it is now - {Again}",
            await RefusalAsync(fixture)
        );
    }

    [Fact]
    public async Task Refuse_When_The_File_Says_Nothing_Of_A_Balance()
    {
        var fixture = WithAccounts();
        fixture.PaidFrom!["accounts"]![1]!.AsObject().Remove("balance");

        Assert.Equal($"paid-from.json account 2: no balance - {Again}", await RefusalAsync(fixture));
    }

    [Theory]
    [InlineData("""{"amountMinor":"1250"}""", "amountMinor")]
    [InlineData("""{"amountMinor":12.5}""", "amountMinor")]
    [InlineData("""{"amountMinor":1000000000000000}""", "amountMinor")]
    [InlineData("""{"asOf":"2026-02-30"}""", "asOf")]
    [InlineData("""{"currency":"uah"}""", "currency")]
    public async Task Show_No_Sum_When_A_Balance_Is_Wrong(string change, string field)
    {
        var fixture = WithAccounts();
        ExtractionFixture.Change(fixture.PaidFrom!["accounts"]![0]!["balance"]!.AsObject(), change);

        Assert.Equal($"paid-from.json account 1 balance: bad {field}", await RefusalAsync(fixture));
    }

    [Fact]
    public async Task Refuse_When_The_Extraction_Does_Not_Have_The_Record()
    {
        var fixture = WithAccounts();
        Spends(fixture)[0]!["id"] = "zz-unknown";

        Assert.StartsWith(
            "paid-from.json zz-unknown: not a spend",
            await RefusalAsync(fixture),
            StringComparison.Ordinal
        );
    }

    [Fact]
    public async Task Refuse_When_A_Spend_Has_No_Entry_Or_Two()
    {
        var missing = WithAccounts();
        var first = Spends(missing)[0]!.DeepClone();
        Spends(missing).RemoveAt(0);
        var twice = WithAccounts();
        Spends(twice).Add(first);

        Assert.Equal($"paid-from.json: no entry for {Id} - {Again}", await RefusalAsync(missing));
        Assert.StartsWith($"paid-from.json {Id}: not a spend", await RefusalAsync(twice), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("""{"basis":"zz"}""", "basis")]
    [InlineData("""{"account":"zz-none"}""", "account")]
    [InlineData("""{"basis":null}""", "basis")]
    public async Task Refuse_When_An_Account_Or_Its_Basis_Is_Wrong(string change, string field)
    {
        var fixture = WithAccounts();
        ExtractionFixture.Change(Spends(fixture)[0]!.AsObject(), change);

        Assert.Equal($"paid-from.json {Id}: bad {field}", await RefusalAsync(fixture));
    }

    [Fact]
    public async Task Refuse_When_A_Spend_Has_No_Basis_Field()
    {
        var fixture = WithAccounts();
        Spends(fixture)[0]!.AsObject().Remove("basis");

        Assert.Equal($"paid-from.json {Id}: bad basis", await RefusalAsync(fixture));
    }

    private static ExtractionFixture WithAccounts()
    {
        var fixture = new ExtractionFixture();
        var paidFrom = fixture.PayWith((Id, "zz-card-980", "bank"), (Other, null, null));
        paidFrom["accounts"]![0]!["balance"] = ExtractionFixture.Object(
            """{"currency":"UAH","amountMinor":-1250,"asOf":"2026-03-20"}"""
        );
        paidFrom["bankRows"]!
            .AsArray()
            .Add(ExtractionFixture.Object("""{"bankRef":"zz-ref","account":"cash","basis":"chosen"}"""));

        return fixture;
    }

    private static JsonArray Spends(ExtractionFixture fixture) => fixture.PaidFrom!["records"]!.AsArray();

    private static async Task<Extraction> ReadAsync(ExtractionFixture fixture) =>
        await ExtractionReader.ReadAsync(await fixture.WriteAsync());

    private static async Task<string> RefusalAsync(ExtractionFixture fixture)
    {
        var folder = await fixture.WriteAsync();

        return (await Assert.ThrowsAsync<ExtractionError>(() => ExtractionReader.ReadAsync(folder))).Message;
    }
}
