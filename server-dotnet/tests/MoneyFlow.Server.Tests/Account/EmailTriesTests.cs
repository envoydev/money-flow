using System.Net;
using MoneyFlow.Server.Mail;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Account;

public sealed class EmailTriesTests(TestDatabase test) : EmailTestBase(test)
{
    [Fact]
    public async Task Count_The_Tries_Of_Both_Routes_Together_When_They_Ask_For_The_Password()
    {
        var statuses = new List<int>();
        for (var tries = 0; tries < 3; tries++)
        {
            statuses.Add((int)(await SaveAsync(Alice, Mine, Wrong)).Status);
            statuses.Add((int)(await ChangePasswordAsync(Alice)).Status);
        }

        Assert.Equal([401, 401, 401, 401, 401, 429], statuses);
        Assert.Equal(HttpStatusCode.Unauthorized, (await ChangePasswordAsync(Bob)).Status);
    }

    [Fact]
    public async Task Save_Nothing_And_Stop_The_Sixth_Try_When_The_Password_Is_Wrong()
    {
        for (var tries = 0; tries < 5; tries++)
        {
            var answer = await SaveAsync(Alice, Mine, Wrong);
            Assert.Equal(HttpStatusCode.Unauthorized, answer.Status);
            Assert.Equal("current_password_wrong", answer.Reason);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await SaveAsync(Alice, Mine)).Status);
        Assert.Equal(HttpStatusCode.OK, (await SaveAsync(Bob, Other)).Status);
        await AssertEmailsAsync(Alice, null, null);
        Assert.Single(Mail.Sent);
        Assert.Equal(5, App.Log.Events("wrong current password").Count);
    }

    [Fact]
    public async Task Keep_The_Email_Waiting_When_The_Mail_Fails()
    {
        Mail.Failure = "ETIMEDOUT";
        Assert.Equal("failed", LinkOf(await SaveAsync(Alice, Mine)));
        await AssertEmailsAsync(Alice, null, Mine);
        var line = Assert.Single(App.Log.Events("mail not sent"));
        Assert.Equal("MailError ETIMEDOUT", line.GetProperty("error").GetString());

        Mail.Failure = null;
        Assert.Equal("sent", LinkOf(await SaveAsync(Alice, Mine)));
        Assert.Equal(HttpStatusCode.NoContent, (await ConfirmAsync(Alice, FakeMail.TokenIn(Mail.Sent[0]))).Status);
    }

    [Fact]
    public async Task Name_The_Missing_Keys_And_Save_Nothing_When_Mail_Is_Not_Set_Up()
    {
        await using var off = await StartAsync(new AppMail(null, ["SMTP_HOST", "APP_URL"]));
        var alice = Alice with { App = off };

        var state = await alice.SendAsync("GET", "/api/account/email");
        var saved = await SaveAsync(alice, Mine);

        Assert.Equal(
            """{"email":null,"waitingEmail":null,"mail":{"ready":false,"missingKeys":["SMTP_HOST","APP_URL"]}}""",
            state.Text
        );
        Assert.Equal(HttpStatusCode.Conflict, saved.Status);
        Assert.Equal("email_not_set_up", saved.Reason);
        Assert.Equal(0, await CountEmailsAsync());
    }

    private static Task<TestAnswer> ChangePasswordAsync(TestSession who) =>
        who.SendAsync(
            "PUT",
            "/api/auth/password",
            new { currentPassword = Wrong, newPassword = "another test password" }
        );
}
