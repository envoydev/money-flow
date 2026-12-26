using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Http;

public sealed class PipelineTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private TestApp? _app;

    private TestApp App => _app ?? throw new InvalidOperationException("the app is not started");

    public async ValueTask InitializeAsync() =>
        _app = await TestApp.StartAsync(test, setup => setup with { Routes = MapTestRoutes });

    public async ValueTask DisposeAsync() => await App.DisposeAsync();

    [Fact]
    public async Task Answer_Not_Found_When_The_Path_Is_Unknown()
    {
        var answer = await App.SendAsync("GET", "/api/nope");

        Assert.Equal(HttpStatusCode.NotFound, answer.Status);
        Assert.Equal("""{"error":{"code":"not_found","message":"Not found."}}""", answer.Text);
        Assert.Equal("application/json; charset=utf-8", answer.Header("content-type"));
    }

    [Theory]
    [InlineData("GET", "/api/find/")]
    [InlineData("GET", "/API/find")]
    [InlineData("GET", "//api/find")]
    [InlineData("GET", "/api//find")]
    [InlineData("GET", "/api/x/../find")]
    [InlineData("GET", "/api%2Ffind")]
    [InlineData("GET", "/")]
    [InlineData("DELETE", "/api/find")]
    [InlineData("OPTIONS", "/api/find")]
    [InlineData("GET", "/api/items/")]
    public async Task Answer_Not_Found_When_The_Path_Is_Not_Exactly_A_Route(string method, string path) =>
        Assert.Equal(HttpStatusCode.NotFound, (await App.SendAsync(method, path)).Status);

    [Theory]
    [InlineData("/api/%66ind")]
    [InlineData("/api/find?q=1")]
    [InlineData("/api/find?")]
    public async Task Find_The_Route_When_The_Path_Is_Escaped_Or_Has_A_Query(string path) =>
        Assert.Equal(HttpStatusCode.OK, (await App.SendAsync("GET", path)).Status);

    [Theory]
    [InlineData("/api/items/1%2F2", "1%2F2")]
    [InlineData("/api/items/%D1%97%D0%B6", "їж")]
    public async Task Give_The_Whole_Segment_When_A_Path_Value_Is_Escaped(string path, string expected) =>
        Assert.Equal(expected, (await App.SendAsync("GET", path)).Json.GetProperty("got").GetString());

    [Fact]
    public async Task Answer_Not_Found_When_A_Path_Value_Is_Over_100_Characters() =>
        Assert.Equal(
            HttpStatusCode.NotFound,
            (await App.SendAsync("GET", $"/api/items/{new string('1', 101)}")).Status
        );

    [Theory]
    [InlineData("/api/%ZZ")]
    [InlineData("/api/%C3")]
    public async Task Refuse_The_Url_When_An_Escape_Is_Broken(string path)
    {
        var answer = await App.SendAsync("GET", path);

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
        Assert.Equal(
            """{"error":{"code":"validation_failed","message":"The request URL is not valid."}}""",
            answer.Text
        );
    }

    [Theory]
    [InlineData("text/plain", "amount=1")]
    [InlineData("application/vnd.zz+json", "{}")]
    public async Task Refuse_A_Body_When_It_Is_No_Json_Type(string type, string body)
    {
        var answer = await App.SendAsync("POST", "/api/strict", TestApp.Json(body, type));

        Assert.Equal(HttpStatusCode.UnsupportedMediaType, answer.Status);
        Assert.Equal("unsupported_media_type", answer.Code);
        Assert.Equal("keep-alive", answer.Header("connection"));
    }

    [Theory]
    [InlineData("application/json; charset=utf-8")]
    [InlineData("Application/JSON")]
    public async Task Take_A_Body_When_The_Type_Is_Json_In_Any_Spelling(string type) =>
        Assert.Equal(
            HttpStatusCode.OK,
            (await App.SendAsync("POST", "/api/strict", TestApp.Json("""{"amount":1}""", type))).Status
        );

    [Theory]
    [InlineData(16 * 1024, HttpStatusCode.OK)]
    [InlineData(16 * 1024 + 1, HttpStatusCode.RequestEntityTooLarge)]
    public async Task Refuse_A_Body_When_It_Is_Over_16_KiB(int size, HttpStatusCode expected)
    {
        var body = """{"amount":1}""".PadRight(size);

        var whole = await App.SendAsync("POST", "/api/strict", TestApp.Json(body));
        var chunked = await App.SendAsync("POST", "/api/strict", TestApp.Json(body), ("Transfer-Encoding", "chunked"));

        Assert.Equal(expected, whole.Status);
        Assert.Equal(expected, chunked.Status);
        if (expected == HttpStatusCode.RequestEntityTooLarge)
        {
            Assert.Equal("payload_too_large", whole.Code);
        }
    }

    [Theory]
    [InlineData("{")]
    [InlineData("")]
    [InlineData("""{"amount":1,"__proto__":{}}""")]
    [InlineData("""{"amount":1,"\u005f_proto__":{}}""")]
    [InlineData("""{"amount":1,"x":[{"constructor":{"prototype":1}}]}""")]
    public async Task Refuse_With_No_Reason_When_The_Body_Is_No_Json(string body)
    {
        var answer = await App.SendAsync("POST", "/api/strict", TestApp.Json(body));

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
        Assert.Equal("""{"error":{"code":"validation_failed","message":"The request is not valid."}}""", answer.Text);
        Assert.Equal("close", answer.Header("connection"));
    }

    [Theory]
    [InlineData("""{"amount":1,"extra":true}""")]
    [InlineData("""{"amount":"12"}""")]
    [InlineData("""{"amount":true}""")]
    [InlineData("""{"amount":null}""")]
    [InlineData("""{"amount":1.5}""")]
    [InlineData("""{"amount":1e400}""")]
    [InlineData("{}")]
    [InlineData("[]")]
    [InlineData("null")]
    public async Task Refuse_With_Its_Reason_When_The_Body_Has_Another_Shape(string body)
    {
        var answer = await App.SendAsync("POST", "/api/strict", TestApp.Json(body));

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
        Assert.Equal(
            """{"error":{"code":"validation_failed","message":"The request is not valid.","reason":"request_invalid"}}""",
            answer.Text
        );
        Assert.Equal("keep-alive", answer.Header("connection"));
    }

    [Theory]
    [InlineData("12", 12)]
    [InlineData("12.0", 12)]
    [InlineData("1.2e1", 12)]
    [InlineData("-0", 0)]
    [InlineData("120E-1", 12)]
    public async Task Read_A_Whole_Number_When_Json_Spells_It_Another_Way(string number, long expected)
    {
        var answer = await App.SendAsync("POST", "/api/strict", TestApp.Json($$"""{"amount":{{number}}}"""));

        Assert.Equal(expected, answer.Json.GetProperty("got").GetInt64());
    }

    [Theory]
    [InlineData("""{"name":"a\u0000b"}""")]
    [InlineData("""{"labels":["ok","a\u0000b"]}""")]
    public async Task Refuse_A_Body_When_A_Text_Holds_Nul(string body)
    {
        var answer = await App.SendAsync("POST", "/api/echo", TestApp.Json(body));

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
        Assert.Equal("request_invalid", answer.Reason);
    }

    [Fact]
    public async Task Refuse_A_Query_When_It_Holds_Nul() =>
        Assert.Equal(HttpStatusCode.BadRequest, (await App.SendAsync("GET", "/api/find?q=a%00b")).Status);

    [Fact]
    public async Task Refuse_A_Nul_When_The_Body_Nests_Thousands_Deep()
    {
        const int Depth = 7_000;
        var body = new string('[', Depth) + "\"a\\u0000b\"" + new string(']', Depth);

        var answer = await App.SendAsync("POST", "/api/echo", TestApp.Json(body));

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
    }

    [Theory]
    [InlineData("q=a+b%2Bc", "a b+c")]
    [InlineData("q=100%", "100%")]
    [InlineData("q=%D1%97", "ї")]
    [InlineData("q", "")]
    [InlineData("q=a=b", "a=b")]
    public async Task Read_The_Query_As_Before_When_It_Has_Escapes(string query, string expected) =>
        Assert.Equal(expected, (await App.SendAsync("GET", $"/api/find?{query}")).Json.GetProperty("got").GetString());

    [Theory]
    [InlineData("q=1&q=2")]
    [InlineData("Q=1")]
    [InlineData("q=1&other=2")]
    public async Task Refuse_The_Query_When_A_Name_Is_Double_Or_Unknown(string query) =>
        Assert.Equal("request_invalid", (await App.SendAsync("GET", $"/api/find?{query}")).Reason);

    [Fact]
    public async Task Say_Nothing_Of_The_Error_When_It_Is_Unexpected()
    {
        var answer = await App.SendAsync("GET", "/api/boom");

        Assert.Equal(HttpStatusCode.InternalServerError, answer.Status);
        Assert.Equal("""{"error":{"code":"internal","message":"Something went wrong on the server."}}""", answer.Text);
        Assert.Contains("secret internals", App.Log.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Send_The_Status_And_The_Code_When_A_Route_Refuses()
    {
        var forbidden = await App.SendAsync("GET", "/api/forbidden");
        var full = await App.SendAsync("GET", "/api/full");

        Assert.Equal(HttpStatusCode.Forbidden, forbidden.Status);
        Assert.Equal(
            """{"error":{"code":"csrf_failed","message":"The request could not be verified."}}""",
            forbidden.Text
        );
        Assert.Equal(HttpStatusCode.BadRequest, full.Status);
        Assert.Equal(
            """{"error":{"code":"validation_failed","message":"At most 20.","reason":"too_many_labels","params":{"max":20}}}""",
            full.Text
        );
    }

    [Theory]
    [InlineData("/api/nope")]
    [InlineData("/api/find")]
    [InlineData("/api/boom")]
    public async Task Send_The_Security_Headers_When_It_Answers_Anything(string path)
    {
        var answer = await App.SendAsync("GET", path);

        Assert.Equal("nosniff", answer.Header("x-content-type-options"));
        Assert.Equal("no-referrer", answer.Header("referrer-policy"));
        Assert.Equal("DENY", answer.Header("x-frame-options"));
        Assert.Equal("noindex, nofollow", answer.Header("x-robots-tag"));
        Assert.Null(answer.Header("server"));
    }

    [Fact]
    public async Task Answer_Head_With_The_Headers_Alone_When_The_Route_Reads()
    {
        var answer = await App.SendAsync("HEAD", "/api/find?q=abc");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal("13", answer.Header("content-length"));
        Assert.Empty(answer.Text);
    }

    private static void MapTestRoutes(IEndpointRouteBuilder app)
    {
        var routes = app.MapGroup(string.Empty).WithMetadata(OpenRoute.Mark);
        routes.MapPost("/api/strict", (RequestInput input) =>
            ApiAnswer.Ok(new { Got = input.Fields("amount").Number("amount", -1000, 1000) })
        );
        routes.MapPost("/api/echo", (RequestInput input) => ApiAnswer.Ok(new { Got = input.Body }));
        routes.MapRead("/api/find", (RequestInput input) =>
            ApiAnswer.Ok(new { Got = input.Query.Only("q").Text("q") })
        );
        routes.MapRead("/api/items/{id}", (string id) => ApiAnswer.Ok(new { Got = id }));
        routes.MapRead("/api/boom", IResult () => throw new InvalidOperationException("secret internals"));
        routes.MapRead("/api/forbidden", IResult () =>
            throw new ApiError(403, ErrorCode.CsrfFailed, "The request could not be verified.")
        );
        routes.MapRead("/api/full", IResult () => throw ApiError.OverLimit(Reason.TooManyLabels, "At most 20.", 20));
    }
}
