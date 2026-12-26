using MoneyFlow.Server.Bills;
using MoneyFlow.Server.Savings;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

/// <summary>A spend of a sheet that a saving paid.</summary>
public sealed class KeptSavingsTests(TestDatabase test) : ImportTest(test)
{
    private const string Saving = "savings:ЗЗ-Car";
    private const string Spent = """{"direction":"spend","amount":"30.00"}""";

    [Fact]
    public async Task Keep_The_Saving_When_The_Spend_Gets_Another_Category()
    {
        var fixture = WithFirst($$"""{"category":"{{Saving}}","amount":"30.00"}""");
        await LoadAsync(fixture);
        await AssertSavingAsync(Saving, -3000);
        await ClassifyAsync((await RecordOfAsync(First)).Id, "ZZ-party");
        await AssertSavingAsync(Saving, -3000);

        await LoadAsync(fixture);

        Assert.Equal("ZZ-party", (await RecordOfAsync(First)).Category);
        await AssertSavingAsync(Saving, -3000);
    }

    [Theory]
    [InlineData("transfer")]
    [InlineData("carry_over")]
    public async Task Name_No_Saving_When_The_Record_Is_No_Spend(string direction)
    {
        await LoadAsync(WithFirst($$"""{"category":"{{Saving}}","direction":"{{direction}}","amount":"30.00"}"""));

        await AssertSavingAsync(null, 3000);
    }

    [Fact]
    public async Task Keep_The_Saving_When_The_Sheet_Still_Plans_The_Bill()
    {
        var fixture = await LoadPaidBillAsync();

        var counts = await LoadAsync(fixture);

        Assert.Equal(1, counts.PaidBillsKept);
        Assert.Empty(counts.LostMarks);
        Assert.Equal("2026-03-21", (await RecordOfAsync(First)).Payment.PaidOn);
        await AssertSavingAsync(Saving, -3000);
    }

    [Fact]
    public async Task Keep_The_Saving_When_The_Sheet_Says_Spent_And_At_The_Next_Import()
    {
        await LoadPaidBillAsync();

        foreach (var _ in Enumerable.Range(0, 2))
        {
            var counts = await LoadAsync(WithFirst(Spent));

            Assert.Equal(0, counts.PaidBillsKept);
            Assert.Empty(counts.LostMarks);
            Assert.Equal(("spend", null, null), (await RecordOfAsync(First)).Payment);
            await AssertSavingAsync(Saving, -3000);
        }
    }

    [Fact]
    public async Task Count_The_Saving_As_Lost_When_The_Sheet_Lost_The_Record()
    {
        await LoadPaidBillAsync();
        await LoadAsync(WithFirst(Spent));
        var spend = await RecordOfAsync(First);

        var counts = await LoadAsync(WithFirst("""{"direction":"spend","amount":"31.00"}"""));

        Assert.Equal([spend.Id], counts.LostMarks);
        await AssertSavingAsync(null, 0);
    }

    private async Task<ExtractionFixture> LoadPaidBillAsync()
    {
        var fixture = WithFirst("""{"direction":"planned","amount":"30.00"}""");
        await LoadAsync(fixture);
        await Database.ExecuteAsync("INSERT INTO categories (user_id, name) VALUES ($1, $2)", Alice.Id, Saving);
        await PayAsync((await RecordOfAsync(First)).Id, new Payment("2026-03-21", null, Saving));

        return fixture;
    }

    private async Task AssertSavingAsync(string? saving, long left)
    {
        var lines = await new SavingsStore(Database).ListAsync(Alice.Id, "2026-03-16");

        Assert.Equal(
            (saving, left),
            ((await RecordOfAsync(First)).Saving, lines.Single(line => line.Category == Saving).SavedMinor)
        );
    }
}
