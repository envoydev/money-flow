using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class SheetsCheckCommandTests(TestDatabase test) : ImportTest(test)
{
    private string _folder = string.Empty;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        var fixture = WithFirst("""{"category":"daily","tags":["daily"]}""");
        await LoadAsync(fixture);
        _folder = await fixture.WriteAsync();
    }

    public override ValueTask DisposeAsync()
    {
        Directory.Delete(_folder, recursive: true);
        GC.SuppressFinalize(this);

        return base.DisposeAsync();
    }

    [Fact]
    public async Task Pass_And_Print_Only_Counts_When_Everything_Matches()
    {
        await AddAppSpendAsync();

        var run = await CommandAsync("alice", _folder);

        Assert.Equal((0, 0), (run.Code, run.Err.Count));
        Assert.Contains("records: expected 3, in database 3, matching 3", run.Out);
        Assert.Contains("missing labels: 1 daily or mandatory records with no label", run.Out);
        Assert.Contains(
            "differences: 0 (amount 0, currency 0, date 0, period 0, direction 0, label 0, category 0, "
                + "category kind 0, tags 0, counted 0, kind 0, missing in database 0, only in database 0)",
            run.Out
        );
        Assert.Equal("result: the database matches the extraction", run.Out[^1]);
        Assert.DoesNotContain("ZZ-", run.Text);
        Assert.Contains("| B2:D2 |  | daily | ZZ-coffee |", await ReportAsync());
    }

    [Fact]
    public async Task Fail_And_Name_The_Field_When_An_Amount_Differs()
    {
        await Database.ExecuteAsync(
            "UPDATE records SET amount_minor = amount_minor + 1 WHERE id = $1",
            (await RecordOfAsync(First)).Id
        );

        var run = await CommandAsync("alice", _folder);

        Assert.Equal((1, "result: differences found"), (run.Code, run.Out[^1]));
        Assert.Contains(run.Out, line => line.StartsWith("differences: 1 (amount 1,", StringComparison.Ordinal));
        Assert.Contains($"| record | {First} | amount | ZZ-2026/ZZ-march.xlsx |", await ReportAsync());
    }

    [Fact]
    public async Task Pass_And_Count_The_Record_When_The_User_Classified_It()
    {
        await ClassifyAsync((await RecordOfAsync(First)).Id, "ZZ-mine", "ZZ-own");

        var run = await CommandAsync("alice", _folder);

        Assert.Equal(0, run.Code);
        Assert.Contains("classified by you: 1 records keep the category and labels you set", run.Out);
    }

    [Fact]
    public async Task Check_Nothing_When_There_Is_No_Such_User()
    {
        var run = await CommandAsync("ZZ-nobody", _folder);

        Assert.Equal((1, "no user zz-nobody - nothing checked"), (run.Code, run.Text));
    }

    [Fact]
    public async Task Print_The_Usage_When_An_Argument_Is_Missing()
    {
        var run = await CommandAsync("alice");

        Assert.Equal((1, "usage: money-flow sheets:check <username> <extraction-dir>"), (run.Code, run.Text));
    }

    private Task<CommandRun> CommandAsync(params string[] args) =>
        CommandRun.OfAsync(Database, tools => SheetsCheckCommand.RunAsync(args, tools));

    private Task<string> ReportAsync() =>
        File.ReadAllTextAsync(Path.Combine(_folder, "migration-check.md"), TestContext.Current.CancellationToken);
}
