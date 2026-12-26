using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;
using Fingerprints = MoneyFlow.Server.DataFingerprint.Fingerprint;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class CheckedImportTests(TestDatabase test) : ImportTest(test)
{
    [Fact]
    public async Task Load_When_The_First_Import_Passes()
    {
        var result = await RunAsync(new ExtractionFixture());

        Assert.Equal((ImportOutcome.Loaded, 3), (result.Import.Outcome, result.Import.Counts!.Records));
        Assert.True(result.Report!.Passed);
    }

    [Fact]
    public async Task Save_Nothing_When_The_Name_Of_A_Saving_Makes_No_Saving()
    {
        var stopped = await RunAsync(WithFirst("""{"category":"saving-ZZ-bank","tags":["savings"]}"""));

        Assert.Equal(ImportOutcome.Refused, stopped.Import.Outcome);
        Assert.Equal(["category kind"], stopped.Report!.Differences.Select(difference => difference.Field));
        Assert.Equal(0, await CountAsync("records"));
        var loaded = await RunAsync(WithFirst("""{"category":"savings:ZZ-bank","tags":["savings"]}"""));
        Assert.Equal(ImportOutcome.Loaded, loaded.Import.Outcome);
    }

    [Fact]
    public async Task Say_So_When_There_Is_No_Such_User()
    {
        await Database.ExecuteAsync("DELETE FROM users WHERE username = 'alice'");

        Assert.Equal(
            new CheckedImportResult(new ImportResult(ImportOutcome.NoUser), null),
            await RunAsync(new ExtractionFixture())
        );
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Keep_The_Earlier_Import_When_A_Loaded_Amount_Is_Wrong(bool allFlags)
    {
        await RunAsync(new ExtractionFixture());
        var before = await Fingerprints.TakeAsync(Database);
        await Database.ExecuteAsync(
            """
            CREATE FUNCTION zz_wrong_amount() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN NEW.amount_minor := NEW.amount_minor + 1; RETURN NEW; END $$
            """
        );
        try
        {
            await Database.ExecuteAsync(
                """
                CREATE TRIGGER zz_wrong_amount BEFORE INSERT ON records
                FOR EACH ROW WHEN (NEW.label = 'ZZ-coffee') EXECUTE FUNCTION zz_wrong_amount()
                """
            );

            var result = await RunAsync(new ExtractionFixture(), new CheckedImportOptions(false, allFlags, allFlags));

            Assert.Equal((ImportOutcome.Refused, false), (result.Import.Outcome, result.Report!.Passed));
        }
        finally
        {
            await Database.ExecuteAsync("DROP FUNCTION zz_wrong_amount CASCADE");
        }

        Assert.Empty(Fingerprints.Differing(before, await Fingerprints.TakeAsync(Database)));
    }

    [Fact]
    public async Task Stop_On_A_Lost_Mark_Until_The_User_Accepts_It()
    {
        await RunAsync(new ExtractionFixture());
        var marked = (await RecordOfAsync(First)).Id;
        await ClassifyAsync(marked, "ZZ-mine");
        var before = await Fingerprints.TakeAsync(Database);
        var fixture = WithFirst("""{"amount":"13"}""");

        var stopped = await RunAsync(fixture, new CheckedImportOptions(KeepBoth: true));

        Assert.Equal((ImportOutcome.Refused, true), (stopped.Import.Outcome, stopped.Report!.Passed));
        Assert.Equal([marked], stopped.Import.Counts!.LostMarks);
        Assert.Empty(Fingerprints.Differing(before, await Fingerprints.TakeAsync(Database)));
        var loaded = await RunAsync(fixture, new CheckedImportOptions(AcceptLost: true));
        Assert.Equal(ImportOutcome.Loaded, loaded.Import.Outcome);
        Assert.Equal([marked], loaded.Import.Counts!.LostMarks);
    }

    [Fact]
    public async Task Stop_On_A_Doubled_Purchase_Until_The_User_Keeps_Both()
    {
        await RunAsync(new ExtractionFixture());
        await AddForCellAsync();
        var before = await Fingerprints.TakeAsync(Database);
        var fixture = WithReadCell();

        var stopped = await RunAsync(fixture, new CheckedImportOptions(AcceptLost: true));

        Assert.Equal(ImportOutcome.Refused, stopped.Import.Outcome);
        Assert.Single(stopped.Import.Counts!.Doubled);
        Assert.Empty(Fingerprints.Differing(before, await Fingerprints.TakeAsync(Database)));
        var kept = await RunAsync(fixture, new CheckedImportOptions(KeepBoth: true));
        Assert.Equal((ImportOutcome.Loaded, 5), (kept.Import.Outcome, await CountAsync("records")));
        Assert.Equal(ImportOutcome.Loaded, (await RunAsync(fixture)).Import.Outcome);
    }

    private async Task<CheckedImportResult> RunAsync(ExtractionFixture fixture, CheckedImportOptions? options = null)
    {
        var folder = await fixture.WriteAsync();
        try
        {
            var extraction = await ExtractionReader.ReadAsync(folder);
            var import = new CheckedImport(new SheetImporter(Database));

            return await import.RunAsync("alice", extraction, options ?? new CheckedImportOptions());
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }
}
