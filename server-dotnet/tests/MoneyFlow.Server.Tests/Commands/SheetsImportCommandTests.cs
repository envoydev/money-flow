using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class SheetsImportCommandTests(TestDatabase test) : ImportTest(test)
{
    private const string Counts =
        "records 3, balances 1, flags 2, skipped cells 1, total mismatches 1 files\n"
        + "cells to settle: 1, totals failing: 1, classifications kept: 0, lost: 0, paid bills kept: 0\n"
        + "marks moved: 0, lost: 0, bills paid in the sheet: 0";
    private const string Texts = "texts translated by known words 0, no translation yet 0";
    private const string NoAccounts = "paid-from.json is missing, no account is given";
    private const string LostCounts =
        "records 2, balances 1, flags 2, skipped cells 1, total mismatches 1 files\n"
        + "cells to settle: 1, totals failing: 1, classifications kept: 0, lost: 1, paid bills kept: 0\n"
        + "marks moved: 0, lost: 1, bills paid in the sheet: 0\n"
        + Texts
        + "\n"
        + NoAccounts;

    private readonly List<string> _folders = [];

    public override ValueTask DisposeAsync()
    {
        _folders.ForEach(folder => Directory.Delete(folder, recursive: true));
        GC.SuppressFinalize(this);

        return base.DisposeAsync();
    }

    [Theory]
    [InlineData("alice")]
    [InlineData("alice", "/nowhere", "--force")]
    public async Task Print_The_Usage_When_The_Arguments_Are_Wrong(params string[] args)
    {
        var run = await CommandAsync(args);

        Assert.Equal(1, run.Code);
        Assert.Equal(
            "usage: money-flow sheets:import <username> <extraction-dir> [--dry-run] [--accept-lost] [--keep-both]",
            run.Text
        );
    }

    [Fact]
    public async Task Load_Nothing_When_There_Is_No_Such_User()
    {
        var run = await CommandAsync("nobody", await FolderAsync());

        Assert.Equal((1, "no user nobody - nothing loaded"), (run.Code, run.Text));
        Assert.Equal(0, await CountAsync("records"));
    }

    [Fact]
    public async Task Load_Nothing_When_Another_User_Has_The_Sheets()
    {
        await ImportAsync(new ExtractionFixture(), "bob");

        var run = await CommandAsync("alice", await FolderAsync());

        Assert.Equal((1, "these sheets are imported for another user - nothing loaded"), (run.Code, run.Text));
    }

    [Fact]
    public async Task Print_Only_Counts_When_It_Is_A_Dry_Run()
    {
        var folder = await FolderAsync();

        var run = await CommandAsync("alice", folder, "--dry-run");

        Assert.Equal((0, $"{Counts}\n{Texts}\n{NoAccounts}\ndry run - nothing saved"), (run.Code, run.Text));
        Assert.Equal(0, await CountAsync("records"));
        Assert.False(File.Exists(ReportIn(folder)));
    }

    [Fact]
    public async Task Load_And_Write_The_Report_When_Everything_Passes()
    {
        var folder = await FolderAsync();

        var run = await CommandAsync("alice", folder);

        Assert.Equal(
            (0, $"{Counts}\n{Texts}\n{NoAccounts}\nreport written to {ReportIn(folder)}"),
            (run.Code, run.Text)
        );
        Assert.Empty(run.Err);
        Assert.Equal(3, await CountAsync("records"));
        var report = await ReadAsync(ReportIn(folder));
        Assert.Contains("| ZZ-2026/ZZ-april.xlsx | ZZ-sheet | H9 | text in an amount cell |", report);
        Assert.Contains("| ZZ-2026/ZZ-april.xlsx | ZZ-sheet!D20 |", report);
    }

    [Fact]
    public async Task Say_What_Paid_The_Spends_When_The_Banks_Were_Compared()
    {
        var fixture = new ExtractionFixture();
        fixture.PayWith((First, "zz-card-980", "bank"));
        fixture.PaidFrom!["accounts"]![0]!["balance"] = ExtractionFixture.Object(
            """{"currency":"UAH","amountMinor":77700,"asOf":"2026-03-20"}"""
        );
        await AddStorageAsync("zz-card");

        var run = await CommandAsync("alice", await FolderAsync(fixture), "--dry-run");

        Assert.Equal(0, run.Code);
        Assert.Equal(
            [
                "paid from: bank 1, probably 1, chosen by you 0, saving 0, no account 0",
                "balances from the banks: 1 set, 0 kept",
                "accounts matched by name: 1",
                "dry run - nothing saved",
            ],
            run.Out.Skip(4)
        );
        Assert.DoesNotContain("777", run.Text);
    }

    [Theory]
    [InlineData]
    [InlineData("--dry-run")]
    public async Task Stop_And_Name_The_Record_When_It_Would_Lose_Its_Mark(params string[] flags)
    {
        var (marked, folder) = await LoseAMarkAsync();

        var run = await CommandAsync(["alice", folder, .. flags]);

        Assert.Equal((1, LostCounts), (run.Code, string.Join('\n', run.Out)));
        Assert.Equal(
            [
                $"stopped: 1 records would lose their marks: {marked} - look at them, then load with --accept-lost",
                "nothing saved",
            ],
            run.Err
        );
        Assert.Equal(3, await CountAsync("records"));
        Assert.False(File.Exists(ReportIn(folder)));
    }

    [Fact]
    public async Task Load_And_Count_The_Lost_Marks_When_The_User_Accepts_It()
    {
        var (_, folder) = await LoseAMarkAsync();

        var rehearsed = await CommandAsync("alice", folder, "--accept-lost", "--dry-run");
        Assert.Equal((0, $"{LostCounts}\ndry run - nothing saved"), (rehearsed.Code, rehearsed.Text));
        Assert.Equal(3, await CountAsync("records"));
        var run = await CommandAsync("alice", folder, "--accept-lost");

        Assert.Equal((0, LostCounts), (run.Code, string.Join('\n', run.Out.SkipLast(1))));
        Assert.Equal(["warning: 1 records lost their marks"], run.Err);
        Assert.Equal(2, await CountAsync("records"));
    }

    [Fact]
    public async Task Stop_And_Say_What_To_Do_When_A_Record_May_Count_Twice()
    {
        await CommandAsync("alice", await FolderAsync());
        var added = await AddForCellAsync();
        var folder = await FolderAsync(WithReadCell());

        var run = await CommandAsync("alice", folder);

        Assert.Equal(1, run.Code);
        Assert.Equal(
            [
                "warning: 1 settled cells are gone from the sheets",
                $"stopped: 1 records you added may count twice: {added} (cell G9:I9) - if it is the same purchase, "
                    + "delete the record you added and load again; --keep-both keeps both",
                "nothing saved",
            ],
            run.Err
        );
        Assert.Equal(4, await CountAsync("records"));
        Assert.Equal(0, (await CommandAsync("alice", folder, "--keep-both")).Code);
        Assert.Equal(5, await CountAsync("records"));
    }

    [Fact]
    public async Task Name_The_Record_When_The_Sheet_Now_Calls_A_Bill_Paid()
    {
        await CommandAsync("alice", await FolderAsync(WithFirst("""{"direction":"planned"}""")));
        var was = (await RecordOfAsync(First)).Id;
        await PayAsync(was, new("2026-03-21", null, null));
        var folder = await FolderAsync();

        var dry = await CommandAsync("alice", folder, "--dry-run");
        var run = await CommandAsync("alice", folder);

        const string Dropped = "warning: 1 bills are paid in the sheet, your account and day are dropped: ";
        Assert.Equal([Dropped + was], dry.Err);
        Assert.Equal([Dropped + (await RecordOfAsync(First)).Id], run.Err);
    }

    [Fact]
    public async Task Name_The_Row_When_Its_Amount_Is_Wrong()
    {
        var run = await CommandAsync("alice", await FolderAsync(WithFirst("""{"amount":"0.055"}""")));

        Assert.Equal((1, $"bad extraction - records.jsonl {First}: bad amount - nothing loaded"), (run.Code, run.Text));
        Assert.Equal(0, await CountAsync("records"));
    }

    [Fact]
    public async Task Name_The_File_Error_When_The_Folder_Is_A_File()
    {
        var file = Path.Combine(await FolderAsync(), "records.jsonl");

        var run = await CommandAsync("alice", file);

        Assert.Equal((1, "import failed: Error ENOTDIR - nothing loaded"), (run.Code, run.Text));
    }

    [Fact]
    public async Task Name_The_Rule_And_Never_The_Row_When_The_Database_Refuses_It()
    {
        var run = await CommandAsync("alice", await FolderAsync(WithFirst("""{"category":" "}""")));

        Assert.Equal(1, run.Code);
        Assert.Matches("^database error 23514 on [a-z_]+ - nothing loaded$", run.Text);
    }

    [Fact]
    public async Task Say_So_When_The_Report_Cannot_Be_Written()
    {
        var folder = await FolderAsync();
        Directory.CreateDirectory(ReportIn(folder));

        var run = await CommandAsync("alice", folder);

        Assert.Equal(1, run.Code);
        Assert.Equal([$"loaded, but the report could not be written to {ReportIn(folder)}: Error EISDIR"], run.Err);
        Assert.Equal(3, await CountAsync("records"));
    }

    private static string ReportIn(string folder) => Path.Combine(folder, "import-report.md");

    private static Task<string> ReadAsync(string path) =>
        File.ReadAllTextAsync(path, TestContext.Current.CancellationToken);

    private Task<CommandRun> CommandAsync(params string[] args) =>
        CommandRun.OfAsync(Database, tools => SheetsImportCommand.RunAsync(args, tools));

    private async Task<string> FolderAsync(ExtractionFixture? fixture = null)
    {
        var folder = await (fixture ?? new ExtractionFixture()).WriteAsync();
        _folders.Add(folder);

        return folder;
    }

    /// <summary>Marks the first record; the sheets of the folder do not have it any more.</summary>
    private async Task<(long Marked, string Folder)> LoseAMarkAsync()
    {
        await CommandAsync("alice", await FolderAsync());
        var marked = (await RecordOfAsync(First)).Id;
        await Database.ExecuteAsync(
            "UPDATE records SET user_classified_at = now(), direction = 'spend', paid_on = '2026-03-21' WHERE id = $1",
            marked
        );
        var fixture = new ExtractionFixture();
        fixture.Records.RemoveAt(0);

        return (marked, await FolderAsync(fixture));
    }
}
