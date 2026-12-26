using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

public sealed class RecordDeleteTests(TestDatabase test) : RecordRoutesTest(test)
{
    [Fact]
    public async Task Delete_The_Record_When_It_Is_Of_The_User()
    {
        var id = await IdOfAsync();

        Assert.Equal(HttpStatusCode.NoContent, (await DeleteAsync(id)).Status);
        Assert.Empty(await ItemsAsync());
    }

    [Fact]
    public async Task Keep_A_Record_Of_A_Sheet_When_It_Is_Deleted()
    {
        var id = await ImportedAsync(Alice.Id, "daily");

        var answer = await DeleteAsync(id);

        AssertRefused(answer, HttpStatusCode.Conflict, "sheet_record");
        var left = Assert.Single(await ItemsAsync());
        Assert.Equal((id, true), (left.GetProperty("id").GetInt64(), left.GetProperty("fromSheet").GetBoolean()));
    }

    [Fact]
    public async Task Answer_404_When_The_Record_Is_Of_Another_User()
    {
        var id = await IdOfAsync();
        var own = await IdOfAsync();

        var answer = await AsBob.SendAsync("DELETE", $"/api/records/{id}");

        AssertRefused(answer, HttpStatusCode.NotFound, "record_missing");
        Assert.Equal("not_found", answer.Code);
        Assert.Equal(HttpStatusCode.NoContent, (await DeleteAsync(own)).Status);
        Assert.Equal([id], await IdsOfAsync(""));
    }

    [Fact]
    public async Task Answer_404_When_There_Is_No_Such_Record() =>
        AssertRefused(await DeleteAsync(999_999), HttpStatusCode.NotFound, "record_missing");

    [Theory]
    [InlineData("0")]
    [InlineData("abc")]
    [InlineData("-1")]
    [InlineData("1234567890123456")]
    public async Task Refuse_The_Id_When_It_Is_No_Id(string id) =>
        Assert.Equal(HttpStatusCode.BadRequest, (await AsAlice.SendAsync("DELETE", $"/api/records/{id}")).Status);

    [Fact]
    public async Task Refuse_The_Delete_When_The_Xsrf_Header_Is_Missing()
    {
        var id = await IdOfAsync();

        var answer = await App.SendAsync("DELETE", $"/api/records/{id}", null, AsAlice.Cookies);

        Assert.Equal(HttpStatusCode.Forbidden, answer.Status);
    }

    [Fact]
    public async Task Answer_A_Delete_And_A_Change_Sent_At_Once_On_Opposite_Legs()
    {
        for (var round = 0; round < 15; round++)
        {
            var (first, second) = await MoveLegsAsync(round);

            var changed = ChangeAsync(first, """{"counted":true}""");
            var deleted = DeleteAsync(second);

            Assert.Equal(HttpStatusCode.NoContent, (await deleted).Status);
            Assert.Contains((await changed).Status, new[] { HttpStatusCode.OK, HttpStatusCode.NotFound });
        }
    }

    [Fact]
    public async Task Delete_Both_Legs_When_One_Leg_Of_A_Move_Is_Deleted()
    {
        var (first, _) = await MoveLegsAsync();
        var moveId = (await GetOneAsync(first)).GetProperty("moveId").GetInt64();
        await IdOfAsync();

        Assert.Equal(HttpStatusCode.NoContent, (await DeleteAsync(first)).Status);

        var left = Assert.Single(await ItemsAsync());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, left.GetProperty("moveId").ValueKind);
        Assert.Empty(await ColumnAsync("SELECT id FROM moves WHERE id = $1", row => row.Number("id"), moveId));
    }
}
