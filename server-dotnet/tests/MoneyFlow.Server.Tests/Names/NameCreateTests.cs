using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Names;

public sealed class NameCreateTests(TestDatabase test) : NameTest(test)
{
    [Theory]
    [InlineData(Categories, "category created")]
    [InlineData(Labels, "label created")]
    public async Task Answer_The_Stored_Spelling_When_The_Name_Is_There(string kind, string message)
    {
        var created = await AddAsync(kind, new { name = " ZZ-Car " });
        var again = await AddAsync(kind, new { name = "zz-car" });

        Assert.Equal((HttpStatusCode.Created, """{"name":"ZZ-Car","created":true}"""), (created.Status, created.Text));
        Assert.Equal((HttpStatusCode.OK, """{"name":"ZZ-Car","created":false}"""), (again.Status, again.Text));
        Assert.Single(App.Log.Events(message));
    }

    [Theory]
    [InlineData("""{"name":""}""", "name_blank")]
    [InlineData("""{"name":"  "}""", "name_blank")]
    [InlineData("""{"name":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}""", "name_too_long")]
    [InlineData("{}", "request_invalid")]
    [InlineData("""{"name":"ZZ-x","other":1}""", "request_invalid")]
    [InlineData("""{"name":5}""", "request_invalid")]
    public async Task Refuse_A_Name_When_It_Is_Wrong(string body, string reason)
    {
        foreach (var kind in new[] { Categories, Labels })
        {
            AssertRefused(await AddAsync(kind, TestApp.Json(body)), HttpStatusCode.BadRequest, reason);
        }
    }

    [Theory]
    [InlineData(Categories)]
    [InlineData(Labels)]
    public async Task Create_A_Name_When_Another_User_Has_It(string kind)
    {
        await AddAsync(kind, new { name = "ZZ-Car" }, AsBob);

        Assert.Equal(HttpStatusCode.Created, (await AddAsync(kind, new { name = "ZZ-Car" })).Status);
    }

    [Theory]
    [InlineData(Categories, "-", "category_reserved")]
    [InlineData(Labels, "Pot", "label_reserved")]
    [InlineData(Labels, "savings", "label_reserved")]
    [InlineData(Labels, "NOT_COUNTED", "label_reserved")]
    public async Task Refuse_A_Name_When_It_Is_Kept(string kind, string name, string reason) =>
        AssertRefused(await AddAsync(kind, new { name }), HttpStatusCode.BadRequest, reason);

    [Fact]
    public async Task Store_The_Sheet_Spelling_When_A_Category_Of_The_Sheets_Is_Added()
    {
        Assert.Equal("""{"name":"daily","created":true}""", (await AddAsync(Categories, new { name = "Daily" })).Text);
        Assert.Equal(HttpStatusCode.Created, (await AddAsync(Labels, new { name = "Daily" })).Status);
    }

    [Fact]
    public async Task Keep_A_Category_And_A_Label_Apart_When_They_Have_One_Name()
    {
        await AddAsync(Labels, new { name = "zz-tag" });

        Assert.Equal(HttpStatusCode.Created, (await AddAsync(Categories, new { name = "ZZ-tag" })).Status);
    }
}
