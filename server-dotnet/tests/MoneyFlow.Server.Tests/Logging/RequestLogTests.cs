using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Logging;

public sealed class RequestLogTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private TestApp? _app;

    private TestApp App => _app ?? throw new InvalidOperationException("the app is not started");

    public async ValueTask InitializeAsync() =>
        _app = await TestApp.StartAsync(test, setup => setup with { Routes = MapTestRoutes });

    public async ValueTask DisposeAsync() => await App.DisposeAsync();

    [Fact]
    public async Task Hold_The_Path_And_Never_The_Query_When_A_Request_Comes()
    {
        await App.SendAsync("GET", "/api/list?q=secret%20coffee");

        var line = Assert.Single(App.Log.Events("incoming request"));
        var request = line.GetProperty("req");
        Assert.Equal(30, line.GetProperty("level").GetInt32());
        Assert.Equal("req-1", line.GetProperty("reqId").GetString());
        Assert.Equal("GET", request.GetProperty("method").GetString());
        Assert.Equal("/api/list", request.GetProperty("url").GetString());
        Assert.Equal("127.0.0.1", request.GetProperty("remoteAddress").GetString());
        Assert.True(request.GetProperty("remotePort").GetInt32() > 0);
        Assert.StartsWith("127.0.0.1:", request.GetProperty("host").GetString(), StringComparison.Ordinal);
        Assert.DoesNotContain("secret", App.Log.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Hold_The_Status_And_The_Time_When_A_Request_Ends()
    {
        await App.SendAsync("GET", "/api/nope");

        var line = Assert.Single(App.Log.Events("request completed"));
        Assert.Equal(404, line.GetProperty("res").GetProperty("statusCode").GetInt32());
        Assert.True(line.GetProperty("responseTime").GetInt64() >= 0);
        Assert.Equal("req-1", line.GetProperty("reqId").GetString());
    }

    [Fact]
    public async Task Name_The_Code_And_The_Constraint_When_The_Database_Refuses_A_Row()
    {
        var answer = await App.SendAsync("GET", "/api/refused");

        Assert.Equal(HttpStatusCode.InternalServerError, answer.Status);
        var error = Assert.Single(App.Log.Events("request failed")).GetProperty("err");
        Assert.Equal("23514", error.GetProperty("code").GetString());
        Assert.Equal("notes_body_check", error.GetProperty("constraint").GetString());
        Assert.Contains(
            "violates check constraint",
            error.GetProperty("message").GetString(),
            StringComparison.Ordinal
        );
        Assert.Contains(nameof(RequestLogTests), error.GetProperty("stack").GetString(), StringComparison.Ordinal);
        Assert.DoesNotContain("secret", App.Log.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Name_The_Reason_And_The_Constraint_When_A_Route_Refuses()
    {
        await App.SendAsync("GET", "/api/unknown");

        var line = Assert.Single(App.Log.Events("request refused"));
        Assert.Equal("validation_failed", line.GetProperty("code").GetString());
        Assert.Equal("storage_unknown", line.GetProperty("reason").GetString());
        Assert.Equal("notes_body_check", line.GetProperty("constraint").GetString());
        Assert.DoesNotContain("secret", App.Log.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Name_The_Reason_And_Not_The_Text_When_A_Body_Has_Another_Shape()
    {
        await App.SendAsync("POST", "/api/typed", new { n = "secret" });

        var line = Assert.Single(App.Log.Events("request refused"));
        Assert.Equal("request_invalid", line.GetProperty("reason").GetString());
        Assert.DoesNotContain("secret", App.Log.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Keep_The_Cause_When_An_Error_Has_One()
    {
        await App.SendAsync("GET", "/api/wrapped");

        var error = Assert.Single(App.Log.Events("request failed")).GetProperty("err");
        Assert.Equal("could not read", error.GetProperty("message").GetString());
        Assert.Equal("the disk is full", error.GetProperty("cause").GetProperty("message").GetString());
    }

    [Fact]
    public async Task Write_One_Whole_Line_Each_When_Requests_Come_Together()
    {
        await Task.WhenAll(Enumerable.Range(0, 50).Select(_ => App.SendAsync("GET", "/api/list")));
        await App.Log.WaitForAsync("request completed", 50);

        var lines = App.Log.Text.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(100, lines.Length);
        Assert.All(lines, line => Assert.Equal(JsonValueKind.Object, JsonElement.Parse(line).ValueKind));
        Assert.Equal(
            50,
            App.Log.Events("incoming request").Select(line => line.GetProperty("reqId").GetString()).Distinct().Count()
        );
    }

    private void MapTestRoutes(IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup(string.Empty).WithMetadata(OpenRoute.Mark);
        routes.MapRead("/api/list", () => ApiAnswer.Ok(new { Ok = true }));
        routes.MapRead("/api/refused", async () =>
        {
            await RefuseARowAsync();

            return ApiAnswer.NoContent();
        });
        routes.MapRead("/api/unknown", async Task<IResult> () =>
        {
            var cause = await Assert.ThrowsAsync<Npgsql.PostgresException>(RefuseARowAsync);

            throw ApiError.Invalid(Reason.StorageUnknown, "Not secret.", cause);
        });
        routes.MapPost("/api/typed", (RequestInput input) =>
            ApiAnswer.Ok(new { N = input.Fields("n").Number("n", 0, 9) })
        );
        routes.MapRead("/api/wrapped", IResult () =>
            throw new InvalidOperationException("could not read", new IOException("the disk is full"))
        );
    }

    /// <summary>Its detail holds the refused row.</summary>
    private Task RefuseARowAsync() =>
        test.Database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync(
                "CREATE TEMP TABLE notes (body TEXT CHECK (body <> 'secret coffee')) ON COMMIT DROP"
            );
            await session.ExecuteAsync("INSERT INTO notes VALUES ($1)", "secret coffee");
        });
}
