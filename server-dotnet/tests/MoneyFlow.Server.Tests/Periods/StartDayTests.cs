using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Periods;

public sealed class StartDayTests(TestDatabase test) : PeriodTest(test)
{
    private const string Settings = "/api/settings";

    [Fact]
    public async Task Start_At_16_When_The_User_Chose_No_Day() =>
        Assert.Equal("""{"periodStartDay":16}""", await ReadAsync(Settings));

    [Fact]
    public async Task Move_Only_Typed_Records_Outside_The_Sheets_When_The_Day_Changes()
    {
        await AddAsync(new RecordSeed("2026-12-01", 10) { Imported = true });
        await AddAsync(new RecordSeed("2026-12-10", 10));
        await AddAsync(new RecordSeed("2026-12-20", 10) { Start = "2026-12-16", End = "2027-01-15" });
        await AddAsync(new RecordSeed("2027-01-20", 10) { Start = "2027-01-16", End = "2027-02-15" });
        await AddAsync(new RecordSeed("2026-12-20", 10) { Start = "2026-12-16", End = "2027-01-15" }, Bob);

        var answer = await ChangeAsync("""{"periodStartDay":1}""");

        Assert.Equal((HttpStatusCode.OK, """{"periodStartDay":1,"recordsMoved":2}"""), (answer.Status, answer.Text));
        var periods = await Test.Database.QueryAsync("SELECT period_start, period_end FROM records ORDER BY id", row =>
            $"{row.Day("period_start")} {row.Day("period_end")}"
        );
        Assert.Equal(
            [
                "2026-11-16 2026-12-15",
                "2026-11-16 2026-12-15",
                "2026-12-16 2026-12-31",
                "2027-01-01 2027-01-31",
                "2026-12-16 2027-01-15",
            ],
            periods
        );
        Assert.Equal("""{"periodStartDay":1}""", await ReadAsync(Settings));
        Assert.Single(App.Log.Events("period start day changed"));
    }

    [Theory]
    [InlineData("""{"periodStartDay":29}""")]
    [InlineData("""{"periodStartDay":0}""")]
    [InlineData("""{"periodStartDay":"16"}""")]
    [InlineData("""{"periodStartDay":16.5}""")]
    [InlineData("""{"periodStartDay":{}}""")]
    [InlineData("""{"periodStartDay":1,"other":1}""")]
    public async Task Refuse_A_Start_Day_When_It_Is_Wrong(string body)
    {
        AssertRefused(await ChangeAsync(body), HttpStatusCode.BadRequest, "request_invalid");
        Assert.Equal("""{"periodStartDay":16}""", await ReadAsync(Settings));
    }

    private Task<TestAnswer> ChangeAsync(string body) => AsAlice.SendAsync("PUT", Settings, TestApp.Json(body));
}
