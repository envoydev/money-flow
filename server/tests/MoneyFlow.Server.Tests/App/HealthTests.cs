using System.Net;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.App;

public sealed class HealthTests(TestDatabase test) : IClassFixture<TestDatabase>
{
    [Fact]
    public async Task Answer_Ok_When_The_Database_Answers()
    {
        await using var app = await TestApp.StartAsync(test);

        var answer = await app.SendAsync("GET", "/api/health");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal("""{"status":"ok"}""", answer.Text);
    }

    [Fact]
    public async Task Answer_Unavailable_And_Log_Why_When_The_Database_Is_Away()
    {
        await using var away = new Database(test.Config with { Port = 1 }, TimeProvider.System, _ => { });
        await using var app = await TestApp.StartAsync(test, setup => setup with { Database = away });

        var answer = await app.SendAsync("GET", "/api/health");

        Assert.Equal(HttpStatusCode.ServiceUnavailable, answer.Status);
        Assert.Equal("""{"error":{"code":"internal","message":"The database does not answer."}}""", answer.Text);
        var line = Assert.Single(app.Log.Events("health check failed"));
        Assert.Equal(40, line.GetProperty("level").GetInt32());
        Assert.Contains("refused", app.Log.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Answer_Not_Found_For_A_Page_When_It_Sends_The_Api_Alone()
    {
        await using var app = await TestApp.StartAsync(test);

        var answer = await app.SendAsync("GET", "/", headers: ("Accept", "text/html,application/xhtml+xml"));

        Assert.Equal(HttpStatusCode.NotFound, answer.Status);
        Assert.Equal("not_found", answer.Code);
    }
}
