using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>The web app on a free local port, over plain HTTP, and a client for it.</summary>
internal sealed class TestApp : IAsyncDisposable
{
    private static readonly IPEndPoint AnyFreePort = new(IPAddress.Loopback, 0);

    private readonly HttpClient _client;

    private TestApp(WebApplication app, LogCapture log)
    {
        App = app;
        Log = log;
        _client = new HttpClient(new SocketsHttpHandler { UseCookies = false, AllowAutoRedirect = false })
        {
            BaseAddress = new Uri(app.Urls.First()),
        };
    }

    public WebApplication App { get; }

    public LogCapture Log { get; }

    /// <summary>Starts the app.</summary>
    /// <param name="test">The database of the test class.</param>
    /// <param name="change">Changes the setup, for example the routes or the mail.</param>
    /// <returns>The running app.</returns>
    public static async Task<TestApp> StartAsync(TestDatabase test, Func<AppSetup, AppSetup>? change = null)
    {
        var log = new LogCapture();
        var setup = new AppSetup
        {
            Database = test.Database,
            Address = AnyFreePort,
            Log = log.Provider(),
        };
        var app = AppFactory.Build(change is null ? setup : change(setup));
        await app.StartAsync();

        return new TestApp(app, log);
    }

    /// <summary>Sends a request.</summary>
    /// <param name="method">The HTTP method.</param>
    /// <param name="path">The path and the query, sent as they are.</param>
    /// <param name="body">An object to send as JSON, or a ready content.</param>
    /// <param name="headers">More headers.</param>
    /// <returns>The answer.</returns>
    public async Task<TestAnswer> SendAsync(
        string method,
        string path,
        object? body = null,
        params (string Name, string Value)[] headers
    )
    {
        var url = new Uri(
            _client.BaseAddress + path[1..],
            new UriCreationOptions { DangerousDisablePathAndQueryCanonicalization = true }
        );
        using var request = new HttpRequestMessage(new HttpMethod(method), url);
        request.Content = body is null ? null : body as HttpContent ?? Json(JsonSerializer.Serialize(body));
        foreach (var (name, value) in headers)
        {
            request.Headers.TryAddWithoutValidation(name, value);
        }

        using var response = await _client.SendAsync(request);

        return await TestAnswer.OfAsync(response);
    }

    /// <summary>Makes a body from a ready text.</summary>
    /// <param name="text">The text.</param>
    /// <param name="contentType">Its type.</param>
    /// <returns>The body.</returns>
    public static HttpContent Json(string text, string contentType = "application/json") =>
        new ByteArrayContent(Encoding.UTF8.GetBytes(text))
        {
            Headers = { ContentType = MediaTypeHeaderValue.Parse(contentType) },
        };

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await App.DisposeAsync();
    }
}
