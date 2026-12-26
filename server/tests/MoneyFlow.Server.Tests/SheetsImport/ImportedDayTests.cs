using System.Text.Json;
using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.Records;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

/// <summary>What the pages show of an imported record that has no day.</summary>
public sealed class ImportedDayTests(TestDatabase test) : RecordRoutesTest(test)
{
    [Fact]
    public async Task List_And_Total_An_Imported_Record_When_It_Has_No_Day()
    {
        var fixture = new ExtractionFixture();
        fixture.Records.RemoveAt(0);
        fixture.Records.RemoveRange(1, fixture.Records.Count - 1);
        fixture.Unknowns.Clear();
        await ImportAsync(fixture);

        var item = Assert.Single(await ItemsAsync("?period=2026-03-16"));
        var totals = await AsAlice.SendAsync("GET", "/api/totals?year=2026");

        Assert.Equal(JsonValueKind.Null, item.GetProperty("occurredOn").ValueKind);
        Assert.Equal(
            ("2026-03-16", "2026-04-15", -300L),
            (
                item.GetProperty("periodStart").GetString(),
                item.GetProperty("periodEnd").GetString(),
                item.GetProperty("amountMinor").GetInt64()
            )
        );
        const string Spend = """[{"currency":"UAH","incomeMinor":0,"spendMinor":-300}]""";
        Assert.Equal(
            $$"""{"year":2026,"months":[{"month":"2026-03","totals":{{Spend}}}],"totals":{{Spend}}}""",
            totals.Text
        );
    }

    private async Task ImportAsync(ExtractionFixture fixture)
    {
        var folder = await fixture.WriteAsync();
        try
        {
            var extraction = await ExtractionReader.ReadAsync(folder);
            var result = await new SheetImporter(Test.Database).ImportAsync("alice", extraction, new ImportOptions());
            Assert.Equal(ImportOutcome.Loaded, result.Outcome);
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }
}
