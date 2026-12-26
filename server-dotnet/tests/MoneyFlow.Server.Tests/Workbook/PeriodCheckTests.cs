using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Workbook;

public sealed class PeriodCheckTests(TestDatabase test) : WorkbookTest(test)
{
    [Fact]
    public async Task Report_Each_File_When_The_Period_Was_Imported()
    {
        var imported = Record with { Imported = true };
        await imported.AddAsync(Test.Database, Alice.Id);
        await imported.AddAsync(Test.Database, Alice.Id);
        var classified = await imported.AddAsync(Test.Database, Alice.Id);
        await Test.Database.ExecuteAsync("UPDATE records SET user_classified_at = now() WHERE id = $1", classified);
        await (imported with { Start = "2026-12-16", End = "2027-01-15" }).AddAsync(Test.Database, Alice.Id);
        await Record.AddAsync(Test.Database, Alice.Id);
        await AddTotalAsync(Alice, "B30", "pass", "0");
        await AddTotalAsync(Alice, "C30", "pass", "0");
        await AddTotalAsync(Alice, "D30", "fail", "-5");
        await AddCellAsync(Alice, "E1");
        await AddCellAsync(Alice, "E2");
        await DismissAsync(await AddCellAsync(Alice, "E3"), dismissed: true);
        await AddTotalAsync(Bob, "B30", "fail", "-9");

        Assert.Equal(
            """
            {"files":[{"file":"ZZ-sheet.xlsx","totals":{"pass":2,"fail":1,"unverifiable":0},"failing":[{"sheet":"ZZ-sheet","cell":"D30","cached":"100","expected":"105","difference":"-5","leftOut":0,"reason":""}],"openCells":2,"movedLate":1}],"changedInApp":2}
            """,
            await ReadAsync("2026-11-16")
        );
    }

    [Fact]
    public async Task Count_A_Sheet_Bill_As_Changed_When_It_Was_Paid_In_The_App()
    {
        var bill = await (Record with { Imported = true }).AddAsync(Test.Database, Alice.Id);
        await Test.Database.ExecuteAsync("UPDATE records SET paid_on = '2026-11-20' WHERE id = $1", bill);

        Assert.EndsWith(
            """
            "changedInApp":1}
            """,
            await ReadAsync("2026-11-16"),
            StringComparison.Ordinal
        );
    }

    [Fact]
    public async Task Answer_No_Files_When_The_Period_Is_Unknown() =>
        Assert.Equal("""{"files":[],"changedInApp":0}""", await ReadAsync("2020-01-16"));

    [Fact]
    public async Task Refuse_The_Period_When_It_Is_No_Day() =>
        AssertRefused(
            await AsAlice.SendAsync("GET", "/api/periods/2026-02-30/check"),
            HttpStatusCode.BadRequest,
            "not_a_day"
        );

    private async Task<string> ReadAsync(string start)
    {
        var answer = await AsAlice.SendAsync("GET", $"/api/periods/{start}/check");
        Assert.Equal(HttpStatusCode.OK, answer.Status);

        return answer.Text;
    }
}
