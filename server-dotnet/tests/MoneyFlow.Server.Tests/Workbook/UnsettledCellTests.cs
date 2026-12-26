using System.Globalization;
using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Workbook;

public sealed class UnsettledCellTests(TestDatabase test) : WorkbookTest(test)
{
    [Fact]
    public async Task Move_A_Cell_Between_The_Lists_When_It_Is_Dismissed_And_Back()
    {
        var first = await AddCellAsync(Alice, "E1");
        var second = await AddCellAsync(Alice, "E2");
        await AddCellAsync(Bob, "E3");
        Assert.Equal([first, second], await ListAsync("?status=open"));

        var dismissed = BodyOf(await DismissAsync(first, dismissed: true), HttpStatusCode.OK);

        Assert.Equal("dismissed", dismissed.GetProperty("status").GetString());
        Assert.Equal([second], await ListAsync(""));
        Assert.Equal([first], await ListAsync("?status=dismissed"));
        Assert.Equal("open", (await DismissAsync(first, dismissed: false)).Json.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Show_Every_Field_When_One_Cell_Is_Asked()
    {
        var id = await AddCellAsync(Alice, "E1");

        var answer = await AsAlice.SendAsync("GET", $"/api/unsettled/{id}");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal(
            $$"""{"id":{{id}},"file":"ZZ-sheet.xlsx","sheet":"ZZ-sheet","cell":"E1","seen":"ZZ-seen","question":"ZZ-question","periodStart":"2026-11-16","periodEnd":"2026-12-15","status":"open","recordId":null}""",
            answer.Text
        );
    }

    [Fact]
    public async Task Page_Fifty_At_A_Time_When_There_Are_More()
    {
        for (var place = 1; place <= 51; place++)
        {
            await AddCellAsync(Alice, $"F{place.ToString("D3", CultureInfo.InvariantCulture)}");
        }

        var first = BodyOf(await AsAlice.SendAsync("GET", "/api/unsettled?status=open"), HttpStatusCode.OK);
        var cursor = first.GetProperty("nextCursor").GetString();
        var second = await AsAlice.SendAsync("GET", $"/api/unsettled?status=open&cursor={cursor}");

        Assert.Equal(50, first.GetProperty("items").GetArrayLength());
        Assert.Equal(1, second.Json.GetProperty("items").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, second.Json.GetProperty("nextCursor").ValueKind);
    }

    [Fact]
    public async Task Refuse_To_Dismiss_A_Cell_When_It_Has_A_Record()
    {
        var id = await AddCellAsync(Alice, "E1");
        var recordId = await Record.AddAsync(Test.Database, Alice.Id);
        await Test.Database.ExecuteAsync("UPDATE records SET unsettled_cell_id = $2 WHERE id = $1", recordId, id);

        var listed = BodyOf(await AsAlice.SendAsync("GET", "/api/unsettled?status=recorded"), HttpStatusCode.OK);

        var cell = Assert.Single(listed.GetProperty("items").EnumerateArray());
        Assert.Equal(
            (id, "recorded", recordId),
            (
                cell.GetProperty("id").GetInt64(),
                cell.GetProperty("status").GetString(),
                cell.GetProperty("recordId").GetInt64()
            )
        );
        AssertRefused(await DismissAsync(id, dismissed: true), HttpStatusCode.Conflict, "cell_has_record");
    }

    [Fact]
    public async Task Answer_404_When_The_Cell_Is_Of_Another_User()
    {
        var id = await AddCellAsync(Bob, "E1");

        AssertRefused(await AsAlice.SendAsync("GET", $"/api/unsettled/{id}"), HttpStatusCode.NotFound, "cell_missing");
        AssertRefused(await DismissAsync(id, dismissed: true), HttpStatusCode.NotFound, "cell_missing");
    }

    [Theory]
    [InlineData("?status=closed")]
    [InlineData("?status=Open")]
    [InlineData("?cursor=abc")]
    [InlineData("?cursor=0")]
    [InlineData("?other=1")]
    public async Task Refuse_The_Query_When_A_Value_Is_Wrong(string query) =>
        AssertRefused(
            await AsAlice.SendAsync("GET", $"/api/unsettled{query}"),
            HttpStatusCode.BadRequest,
            "request_invalid"
        );

    [Fact]
    public async Task Answer_403_When_The_Xsrf_Header_Is_Missing()
    {
        var id = await AddCellAsync(Alice, "E1");

        var answer = await App.SendAsync("PATCH", $"/api/unsettled/{id}", new { dismissed = true }, AsAlice.Cookies);

        Assert.Equal(HttpStatusCode.Forbidden, answer.Status);
    }

    private async Task<IReadOnlyList<long>> ListAsync(string query) =>
        [
            .. BodyOf(await AsAlice.SendAsync("GET", $"/api/unsettled{query}"), HttpStatusCode.OK)
                .GetProperty("items")
                .EnumerateArray()
                .Select(cell => cell.GetProperty("id").GetInt64()),
        ];
}
