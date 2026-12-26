using System.Net;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.App;

public sealed partial class AppRoutesTests(TestDatabase test) : IClassFixture<TestDatabase>
{
    /// <summary>A new route is found here by itself; it needs a session until it is added to this list.</summary>
    private static readonly string[] Open =
    [
        "GET /api/health",
        "HEAD /api/health",
        "POST /api/auth/login",
        "POST /api/auth/password/forgot",
        "POST /api/auth/password/reset",
    ];

    [Fact]
    public async Task Refuse_Every_Route_But_The_Open_Ones_When_There_Is_No_Session()
    {
        await using var app = await TestApp.StartAsync(test);
        var routes = app
            .App.Services.GetRequiredService<EndpointDataSource>()
            .Endpoints.OfType<RouteEndpoint>()
            .SelectMany(route =>
                route.Metadata.GetRequiredMetadata<HttpMethodMetadata>().HttpMethods.Select(method => (method, route))
            )
            .ToList();

        var answered = new List<string>();
        foreach (var (method, route) in routes)
        {
            var path = Parameter().Replace(route.RoutePattern.RawText ?? string.Empty, "1");
            var answer = await app.SendAsync(method, path, method is "GET" or "HEAD" ? null : new { });
            if (answer.Status != HttpStatusCode.Unauthorized || (method != "HEAD" && answer.Code != "unauthenticated"))
            {
                answered.Add($"{method} {route.RoutePattern.RawText}");
            }
        }

        Assert.True(routes.Count > Open.Length);
        Assert.Equal(Open, answered.Order(StringComparer.Ordinal));
    }

    [GeneratedRegex(@"\{\w+\}")]
    private static partial Regex Parameter();
}
