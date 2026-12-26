using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Auth;

public sealed class PasswordChangeTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private const string NewPassword = "another test password";
    private const string Wrong = "ZZ-wrong";

    private TestApp? _app;
    private TestUser? _alice;
    private TestSession? _here;

    private TestApp App => _app ?? throw new InvalidOperationException("the app is not started");

    private TestUser Alice => _alice ?? throw new InvalidOperationException("the user is not added");

    private TestSession Here => _here ?? throw new InvalidOperationException("the user is not signed in");

    public async ValueTask InitializeAsync()
    {
        await test.ClearUsersAsync();
        _alice = await TestUsers.AddAsync(test.Database, "alice");
        _app = await TestApp.StartAsync(test);
        _here = await TestSession.StartAsync(_app, _alice);
    }

    public async ValueTask DisposeAsync()
    {
        string[] passwords = [TestUsers.Password, NewPassword, Wrong, "xxxxxxxxxxx"];
        Assert.All(passwords, password => Assert.DoesNotContain(password, App.Log.Text, StringComparison.Ordinal));
        await App.DisposeAsync();
    }

    [Fact]
    public async Task Keep_This_Session_And_End_The_Others_When_The_Password_Changes()
    {
        var bob = await TestUsers.AddAsync(test.Database, "bob");
        var there = await TestSession.StartAsync(App, Alice);
        var asBob = await TestSession.StartAsync(App, bob);

        Assert.Equal(HttpStatusCode.NoContent, (await ChangeAsync(NewPassword)).Status);

        Assert.Equal(HttpStatusCode.OK, (await Here.SendAsync("GET", "/api/auth/me")).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await there.SendAsync("GET", "/api/auth/me")).Status);
        Assert.Equal(HttpStatusCode.OK, (await asBob.SendAsync("GET", "/api/auth/me")).Status);
        Assert.Equal(HttpStatusCode.OK, await LoginAsync("alice", NewPassword));
        Assert.Equal(HttpStatusCode.Unauthorized, await LoginAsync("alice", TestUsers.Password));
        Assert.Equal(HttpStatusCode.OK, await LoginAsync("bob", TestUsers.Password));
        var line = Assert.Single(App.Log.Events("password changed"));
        Assert.Equal(1, line.GetProperty("endedSessions").GetInt32());
    }

    [Fact]
    public async Task Change_Nothing_And_Stop_The_Sixth_Try_When_The_Current_Password_Is_Wrong()
    {
        for (var tries = 0; tries < 5; tries++)
        {
            var answer = await ChangeAsync(NewPassword, Wrong);
            Assert.Equal(HttpStatusCode.Unauthorized, answer.Status);
            Assert.Equal("invalid_credentials", answer.Code);
            Assert.Equal("current_password_wrong", answer.Reason);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await ChangeAsync(NewPassword)).Status);
        Assert.Equal(HttpStatusCode.OK, await LoginAsync("alice", TestUsers.Password));
        Assert.Equal(5, App.Log.Events("wrong current password").Count);
    }

    [Fact]
    public async Task Refuse_The_New_Password_When_It_Has_11_Or_257_Characters()
    {
        var tooShort = await ChangeAsync(new string('x', 11));
        var tooLong = await ChangeAsync(new string('x', 257));

        Assert.Equal(HttpStatusCode.BadRequest, tooShort.Status);
        Assert.Equal(
            """{"error":{"code":"validation_failed","message":"The new password must have at least 12 characters.","reason":"password_too_short","params":{"min":12}}}""",
            tooShort.Text
        );
        Assert.Equal(HttpStatusCode.BadRequest, tooLong.Status);
        Assert.Equal("request_invalid", tooLong.Reason);
        Assert.Equal(HttpStatusCode.OK, await LoginAsync("alice", TestUsers.Password));
    }

    [Theory]
    [InlineData(12)]
    [InlineData(256)]
    public async Task Take_The_New_Password_When_Its_Length_Is_At_A_Limit(int length)
    {
        var password = new string('y', length);

        Assert.Equal(HttpStatusCode.NoContent, (await ChangeAsync(password)).Status);
        Assert.Equal(HttpStatusCode.OK, await LoginAsync("alice", password));
    }

    [Fact]
    public async Task Let_One_Win_When_Two_Changes_Come_At_Once()
    {
        var both = await Task.WhenAll(ChangeAsync(NewPassword), ChangeAsync("a third test password"));

        Assert.Equal(
            [HttpStatusCode.NoContent, HttpStatusCode.Unauthorized],
            both.Select(answer => answer.Status).Order()
        );
    }

    [Fact]
    public async Task End_The_Waiting_Reset_Links_And_Keep_The_Email_When_The_Password_Changes()
    {
        await test.Database.ExecuteAsync(
            """
            WITH added AS (
              INSERT INTO user_emails (user_id, email, confirmed_at)
              VALUES ($1, 'zz-a@example.test', now()) RETURNING id
            )
            INSERT INTO password_resets (email_id, token_hash, expires_at)
            SELECT id, $2, now() + interval '30 minutes' FROM added
            """,
            Alice.Id,
            new byte[32]
        );

        await ChangeAsync(NewPassword);

        var left = await test.Database.QueryAsync(
            "SELECT (SELECT count(*) FROM password_resets) AS links, (SELECT count(*) FROM user_emails) AS emails",
            row => (row.Number("links"), row.Number("emails"))
        );
        Assert.Equal([(0, 1)], left);
    }

    private Task<TestAnswer> ChangeAsync(string newPassword, string currentPassword = TestUsers.Password) =>
        Here.SendAsync("PUT", "/api/auth/password", new { currentPassword, newPassword });

    private async Task<HttpStatusCode> LoginAsync(string username, string password) =>
        (await App.SendAsync("POST", "/api/auth/login", new { username, password })).Status;
}
