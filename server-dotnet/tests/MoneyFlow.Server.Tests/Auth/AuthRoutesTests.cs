using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Auth;

public sealed class AuthRoutesTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private const string Wrong = "not the password at all";
    private const string TokenPattern = "^[A-Za-z0-9_-]{43}$";

    private TestApp? _app;
    private TestUser? _alice;

    private TestApp App => _app ?? throw new InvalidOperationException("the app is not started");

    private TestUser Alice => _alice ?? throw new InvalidOperationException("the user is not added");

    public async ValueTask InitializeAsync()
    {
        await test.ClearUsersAsync();
        _alice = await TestUsers.AddAsync(test.Database, "alice");
        _app = await TestApp.StartAsync(test);
    }

    public async ValueTask DisposeAsync() => await App.DisposeAsync();

    [Fact]
    public async Task Answer_The_User_And_Set_Both_Cookies_When_The_Login_Fits()
    {
        var answer = await LoginAsync("alice", Alice.Password);

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal($$$"""{"user":{"id":{{{Alice.Id}}},"username":"alice","name":"alice"}}""", answer.Text);
        var token = answer.CookieValue("mf_session");
        var xsrf = answer.CookieValue("XSRF-TOKEN");
        Assert.Matches(TokenPattern, token);
        Assert.Equal(
            $"mf_session={token}; Max-Age=2592000; Path=/api; HttpOnly; Secure; SameSite=Strict",
            answer.Cookie("mf_session")
        );
        Assert.Equal(
            $"XSRF-TOKEN={xsrf}; Max-Age=2592000; Path=/; Secure; SameSite=Strict",
            answer.Cookie("XSRF-TOKEN")
        );
    }

    [Fact]
    public async Task Store_Only_The_Hash_When_It_Issues_A_Token()
    {
        var alice = await TestSession.StartAsync(App, Alice);

        var stored = await test.Database.QueryAsync(
            "SELECT token_hash = convert_to($1, 'UTF8') AS plain, token_hash = sha256(convert_to($1, 'UTF8')) AS hashed FROM sessions",
            row => (row.Flag("plain"), row.Flag("hashed")),
            alice.Token
        );

        Assert.Equal([(false, true)], stored);
    }

    [Fact]
    public async Task Answer_The_Same_When_The_Password_Is_Wrong_Or_The_User_Is_Unknown()
    {
        var wrong = await LoginAsync("alice", Wrong);
        var unknown = await LoginAsync("nobody", Wrong);

        Assert.Equal(HttpStatusCode.Unauthorized, wrong.Status);
        Assert.Equal(HttpStatusCode.Unauthorized, unknown.Status);
        Assert.Equal(wrong.Text, unknown.Text);
        Assert.Equal("invalid_credentials", wrong.Code);
        Assert.Equal(
            ["bad_password", "unknown_user"],
            App.Log.Events("login failed").Select(line => line.GetProperty("reason").GetString())
        );
        Assert.DoesNotContain("nobody", App.Log.Text, StringComparison.Ordinal);
        Assert.DoesNotContain(Wrong, App.Log.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Accept_The_Name_When_It_Has_Another_Case_And_Spaces() =>
        Assert.Equal(HttpStatusCode.OK, (await LoginAsync("  Alice ", Alice.Password)).Status);

    [Fact]
    public async Task Delete_The_Ended_Sessions_Of_The_User_When_They_Sign_In()
    {
        await TestSession.StartAsync(App, Alice);
        await test.Database.ExecuteAsync("UPDATE sessions SET expires_at = now() - interval '1 day'");

        await TestSession.StartAsync(App, Alice);

        Assert.Equal(1, await CountSessionsAsync());
    }

    [Fact]
    public async Task Stop_The_Sixth_Try_In_A_Minute_When_The_Name_Is_The_Same_In_Any_Spelling()
    {
        string[] spellings = [" Alice", "alice ", "ALICE", "alice", "Alice"];
        foreach (var name in spellings)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await LoginAsync(name, Wrong)).Status);
        }

        var sixth = await LoginAsync("alice", Alice.Password);

        Assert.Equal(HttpStatusCode.TooManyRequests, sixth.Status);
        Assert.Equal("rate_limited", sixth.Code);
        Assert.Equal("0", sixth.Header("x-ratelimit-remaining"));
        Assert.InRange(int.Parse(sixth.Header("retry-after") ?? "", null), 1, 60);
    }

    [Fact]
    public async Task Refuse_The_Login_When_The_Body_Has_Another_Field()
    {
        var body = new
        {
            username = "alice",
            password = Alice.Password,
            admin = true,
        };

        var answer = await App.SendAsync("POST", "/api/auth/login", body);

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
        Assert.Null(answer.Header("x-ratelimit-limit"));
    }

    [Fact]
    public async Task Show_The_User_And_Set_No_Cookie_When_The_Session_Is_New()
    {
        var alice = await TestSession.StartAsync(App, Alice);

        var answer = await alice.SendAsync("GET", "/api/auth/me");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal($$$"""{"user":{"id":{{{Alice.Id}}},"username":"alice","name":"alice"}}""", answer.Text);
        Assert.Null(answer.Header("set-cookie"));
    }

    [Theory]
    [InlineData("GET", "/api/auth/me")]
    [InlineData("POST", "/api/auth/logout")]
    public async Task Refuse_And_Clear_Both_Cookies_When_There_Is_No_Session(string method, string path) =>
        AssertSignedOut(await App.SendAsync(method, path));

    [Fact]
    public async Task Refuse_And_Clear_Both_Cookies_When_The_Session_Has_Ended()
    {
        var alice = await TestSession.StartAsync(App, Alice);
        await test.Database.ExecuteAsync("UPDATE sessions SET expires_at = now() - interval '1 second'");

        AssertSignedOut(await alice.SendAsync("GET", "/api/auth/me"));
    }

    [Fact]
    public async Task Renew_The_Session_To_30_Days_When_Its_Last_Renewal_Is_A_Day_Old()
    {
        var alice = await TestSession.StartAsync(App, Alice);
        await test.Database.ExecuteAsync("UPDATE sessions SET expires_at = now() + interval '28 days'");

        var answer = await alice.SendAsync("GET", "/api/auth/me");

        Assert.Equal(alice.Token, answer.CookieValue("mf_session"));
        Assert.Equal(alice.Xsrf, answer.CookieValue("XSRF-TOKEN"));
        Assert.Contains("Max-Age=2592000", answer.Cookie("mf_session"), StringComparison.Ordinal);
        var days = await test.Database.QueryAsync(
            "SELECT round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM sessions",
            row => row.Number("days")
        );
        Assert.Equal([30], days);
    }

    [Fact]
    public async Task Send_Each_Cookie_Once_When_A_Session_To_Renew_Signs_Out()
    {
        var alice = await TestSession.StartAsync(App, Alice);
        await test.Database.ExecuteAsync("UPDATE sessions SET expires_at = now() + interval '28 days'");

        var answer = await alice.SendAsync("POST", "/api/auth/logout");

        Assert.Equal(2, answer.Headers["Set-Cookie"].Length);
        Assert.Equal(string.Empty, answer.CookieValue("mf_session"));
    }

    [Fact]
    public async Task Issue_A_New_Xsrf_Token_When_Its_Cookie_Is_Gone()
    {
        var alice = await TestSession.StartAsync(App, Alice);

        var me = await App.SendAsync("GET", "/api/auth/me", null, ("Cookie", $"mf_session={alice.Token}"));
        var fresh = alice with { Xsrf = me.CookieValue("XSRF-TOKEN") };

        Assert.Matches(TokenPattern, fresh.Xsrf);
        Assert.Equal(HttpStatusCode.NoContent, (await fresh.SendAsync("POST", "/api/auth/logout")).Status);
    }

    [Fact]
    public async Task Refuse_To_Write_When_The_Xsrf_Header_Is_Missing_Or_Wrong()
    {
        var alice = await TestSession.StartAsync(App, Alice);

        var missing = await App.SendAsync("POST", "/api/auth/logout", null, alice.Cookies);
        var wrong = await App.SendAsync(
            "POST",
            "/api/auth/logout",
            null,
            alice.Cookies,
            ("X-XSRF-TOKEN", new string('x', 43))
        );

        Assert.Equal(HttpStatusCode.Forbidden, missing.Status);
        Assert.Equal("csrf_failed", missing.Code);
        Assert.Equal(HttpStatusCode.Forbidden, wrong.Status);
        Assert.Equal(2, App.Log.Events("xsrf check failed").Count);
        Assert.Equal(1, await CountSessionsAsync());
    }

    [Fact]
    public async Task End_The_Session_When_The_User_Signs_Out()
    {
        var alice = await TestSession.StartAsync(App, Alice);

        var answer = await alice.SendAsync("POST", "/api/auth/logout");

        Assert.Equal(HttpStatusCode.NoContent, answer.Status);
        Assert.Contains("Max-Age=0", answer.Cookie("mf_session"), StringComparison.Ordinal);
        Assert.Equal(0, await CountSessionsAsync());
        AssertSignedOut(await alice.SendAsync("GET", "/api/auth/me"));
    }

    [Fact]
    public async Task Refuse_Before_It_Reads_The_Body_When_There_Is_No_Session()
    {
        var answer = await App.SendAsync("PUT", "/api/auth/password", TestApp.Json("{", "text/plain"));

        AssertSignedOut(answer);
    }

    private static void AssertSignedOut(TestAnswer answer)
    {
        Assert.Equal(HttpStatusCode.Unauthorized, answer.Status);
        Assert.Equal("""{"error":{"code":"unauthenticated","message":"Sign in to continue."}}""", answer.Text);
        Assert.Equal(
            [
                "mf_session=; Max-Age=0; Path=/api; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict",
                "XSRF-TOKEN=; Max-Age=0; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; SameSite=Strict",
            ],
            answer.Headers["Set-Cookie"]
        );
    }

    private Task<TestAnswer> LoginAsync(string username, string password) =>
        App.SendAsync("POST", "/api/auth/login", new { username, password });

    private async Task<long> CountSessionsAsync() =>
        (await test.Database.QueryAsync("SELECT count(*) AS n FROM sessions", row => row.Number("n")))[0];
}
