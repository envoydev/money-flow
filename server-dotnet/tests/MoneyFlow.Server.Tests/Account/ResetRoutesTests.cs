using System.Net;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Account;

public sealed class ResetRoutesTests(TestDatabase test) : ResetTestBase(test)
{
    [Fact]
    public async Task Set_The_Password_Once_And_End_Every_Session_When_The_Link_Works()
    {
        var here = await TestSession.StartAsync(App, Alice);
        var there = await TestSession.StartAsync(App, Alice);
        await ForgotAsync(Mine);
        await ForgotAsync(Mine);
        string[] tokens = [.. Mail.Sent.Select(FakeMail.TokenIn)];

        Assert.Equal(HttpStatusCode.NoContent, (await ResetAsync(tokens[0])).Status);

        Assert.Equal(HttpStatusCode.Unauthorized, (await here.SendAsync("GET", "/api/auth/me")).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await there.SendAsync("GET", "/api/auth/me")).Status);
        Assert.Equal(HttpStatusCode.OK, await LoginAsync(NewPassword));
        Assert.Equal(HttpStatusCode.Unauthorized, await LoginAsync(TestUsers.Password));
        Assert.Single(App.Log.Events("password reset"));
        foreach (var token in tokens)
        {
            var again = await ResetAsync(token, "a third test password");
            Assert.Equal(HttpStatusCode.BadRequest, again.Status);
            Assert.Equal("link_invalid", again.Reason);
        }
    }

    [Fact]
    public async Task Refuse_When_30_Minutes_Are_Over_Or_The_Link_Never_Was()
    {
        await ForgotAsync(Mine);
        await Test.Database.ExecuteAsync("UPDATE password_resets SET expires_at = now() - interval '1 second'");

        Assert.Equal("link_invalid", (await ResetAsync(FakeMail.TokenIn(Mail.Sent[0]))).Reason);
        Assert.Equal("link_invalid", (await ResetAsync("ZZ-token")).Reason);
        Assert.Equal(HttpStatusCode.OK, await LoginAsync(TestUsers.Password));
    }

    [Fact]
    public async Task Let_One_Win_When_A_Link_Is_Used_Twice_At_Once()
    {
        await ForgotAsync(Mine);
        var token = FakeMail.TokenIn(Mail.Sent[0]);

        var both = await Task.WhenAll(ResetAsync(token), ResetAsync(token, "a third test password"));

        Assert.Equal(
            [HttpStatusCode.NoContent, HttpStatusCode.BadRequest],
            both.Select(answer => answer.Status).Order()
        );
    }

    [Fact]
    public async Task Keep_The_Link_When_The_New_Password_Is_Refused()
    {
        await ForgotAsync(Mine);
        var token = FakeMail.TokenIn(Mail.Sent[0]);

        var tooShort = await ResetAsync(token, new string('x', 11));

        Assert.Equal(HttpStatusCode.BadRequest, tooShort.Status);
        Assert.Contains(
            "\"reason\":\"password_too_short\",\"params\":{\"min\":12}",
            tooShort.Text,
            StringComparison.Ordinal
        );
        Assert.Equal("request_invalid", (await ResetAsync(token, new string('x', 257))).Reason);
        Assert.Equal(HttpStatusCode.NoContent, (await ResetAsync(token, new string('x', 12))).Status);
    }

    [Fact]
    public async Task Refuse_When_The_Email_Of_The_Link_Is_Removed()
    {
        await ForgotAsync(Mine);
        await Test.Database.ExecuteAsync("DELETE FROM user_emails");

        Assert.Equal("link_invalid", (await ResetAsync(FakeMail.TokenIn(Mail.Sent[0]))).Reason);
    }

    [Fact]
    public async Task Refuse_The_Link_Of_The_Old_Email_When_A_New_One_Is_Confirmed()
    {
        await ForgotAsync(Mine);
        var alice = await TestSession.StartAsync(App, Alice);
        await alice.SendAsync(
            "PUT",
            "/api/account/email",
            new
            {
                email = "zz-new@example.test",
                currentPassword = TestUsers.Password,
                language = "en",
            }
        );
        var token = FakeMail.TokenIn(Mail.Sent[1]);
        var confirmed = await alice.SendAsync("POST", "/api/account/email/confirm", new { token });
        Assert.Equal(HttpStatusCode.NoContent, confirmed.Status);

        Assert.Equal("link_invalid", (await ResetAsync(FakeMail.TokenIn(Mail.Sent[0]))).Reason);
        Assert.Equal(HttpStatusCode.OK, await LoginAsync(TestUsers.Password));
    }

    [Fact]
    public async Task Stop_The_Sixth_Try_In_A_Minute_When_The_Caller_Guesses()
    {
        for (var tries = 0; tries < 5; tries++)
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await ResetAsync("ZZ-token")).Status);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await ResetAsync("ZZ-token")).Status);
    }

    [Fact]
    public async Task Store_The_Hash_For_30_Minutes_When_It_Makes_A_Link()
    {
        await ForgotAsync(Mine);

        var stored = await Test.Database.QueryAsync(
            """
            SELECT token_hash = $1 AS hashed, round(extract(epoch FROM expires_at - now()) / 60)::int AS minutes
              FROM password_resets
            """,
            row => (row.Flag("hashed"), row.Number("minutes")),
            SessionStore.HashOf(FakeMail.TokenIn(Mail.Sent[0]))
        );
        Assert.Equal([(true, 30)], stored);
    }
}
