namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>A signed-in user, who sends requests with their cookies and their XSRF header.</summary>
internal sealed record TestSession(TestApp App, string Token, string Xsrf)
{
    /// <summary>The cookies, for a request that a test builds itself.</summary>
    public (string Name, string Value) Cookies => ("Cookie", $"mf_session={Token}; XSRF-TOKEN={Xsrf}");

    /// <summary>The header that proves the request comes from the app.</summary>
    public (string Name, string Value) XsrfHeader => ("X-XSRF-TOKEN", Xsrf);

    /// <summary>Signs a user in.</summary>
    /// <param name="app">The app.</param>
    /// <param name="user">The user.</param>
    /// <returns>The session.</returns>
    public static async Task<TestSession> StartAsync(TestApp app, TestUser user)
    {
        var answer = await app.SendAsync(
            "POST",
            "/api/auth/login",
            new { username = user.Username, password = user.Password }
        );
        Assert.Equal(System.Net.HttpStatusCode.OK, answer.Status);

        return new TestSession(app, answer.CookieValue("mf_session"), answer.CookieValue("XSRF-TOKEN"));
    }

    /// <summary>Sends a request of the user.</summary>
    /// <param name="method">The HTTP method.</param>
    /// <param name="path">The path and the query.</param>
    /// <param name="body">An object to send as JSON, or a ready content.</param>
    /// <returns>The answer.</returns>
    public Task<TestAnswer> SendAsync(string method, string path, object? body = null) =>
        App.SendAsync(method, path, body, Cookies, XsrfHeader);
}
