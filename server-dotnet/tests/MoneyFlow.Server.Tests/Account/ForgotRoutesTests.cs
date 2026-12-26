using System.Net;
using MoneyFlow.Server.Mail;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Account;

public sealed class ForgotRoutesTests(TestDatabase test) : ResetTestBase(test)
{
    private static readonly string[] PerRequest = ["Date", "x-ratelimit-remaining", "x-ratelimit-reset"];

    [Fact]
    public async Task Answer_The_Same_When_The_Address_Is_Unknown()
    {
        await Test.Database.ExecuteAsync(
            """
            INSERT INTO user_emails (user_id, email, confirm_hash, confirm_expires_at)
            VALUES ($1, 'zz-waiting@example.test', $2, now() + interval '1 day')
            """,
            Alice.Id,
            new byte[32]
        );

        var answers = new List<string>();
        foreach (var email in (string[])[Mine, Unknown, "zz-waiting@example.test", "zz"])
        {
            var answer = await ForgotAsync(email);
            var headers = answer
                .Headers.Where(header => !PerRequest.Contains(header.Key, StringComparer.OrdinalIgnoreCase))
                .Select(header => $"{header.Key}: {string.Join(',', header.Value)}");
            answers.Add($"{answer.Status} '{answer.Text}' {string.Join('\n', headers)}");
        }

        Assert.StartsWith("Accepted ''", answers[0], StringComparison.Ordinal);
        Assert.Single(answers.Distinct());
        Assert.Equal([Mine], Mail.Sent.Select(mail => mail.To));
        Assert.All(App.Log.Events("reset link refused"), line =>
            Assert.Equal("unknown_email", line.GetProperty("reason").GetString())
        );
    }

    [Fact]
    public async Task Answer_First_When_The_Look_Up_Must_Wait()
    {
        await Test.Database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync("LOCK TABLE user_emails IN ACCESS EXCLUSIVE MODE");
            Assert.Equal(HttpStatusCode.Accepted, (await AskAsync(Mine)).Status);
            Assert.Equal(0, CountOutcomes());
        });

        await WaitForOutcomesAsync(1);
    }

    [Fact]
    public async Task Wait_For_The_Mail_When_The_Server_Stops()
    {
        var held = new TaskCompletionSource();
        Mail.Held = held.Task;
        Assert.Equal(HttpStatusCode.Accepted, (await AskAsync(Mine)).Status);
        Assert.Equal(0, CountOutcomes());

        var stopped = App.DisposeAsync().AsTask();
        held.SetResult();
        await stopped;

        Assert.Equal(1, CountOutcomes());
    }

    [Fact]
    public async Task Build_The_Link_On_The_Set_Address_When_The_Request_Names_Another_Host()
    {
        await ForgotAsync(Mine.ToUpperInvariant());

        var mail = Assert.Single(Mail.Sent);
        Assert.Equal(Mine, mail.To);
        Assert.Equal("Set a new password for Money Flow", mail.Subject);
        Assert.StartsWith(
            $"{FakeMail.AppUrl}/reset-password#",
            FakeMail.LinkIn(mail).ToString(),
            StringComparison.Ordinal
        );
    }

    [Fact]
    public async Task Write_The_Mail_In_Ukrainian_When_The_Page_Is_Ukrainian()
    {
        await ForgotAsync(Mine, "uk");

        Assert.Equal("Новий пароль для Money Flow", Mail.Sent[0].Subject);
        Assert.Contains("30 хвилин", Mail.Sent[0].Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Send_No_Fourth_Link_When_Three_Work()
    {
        for (var count = 0; count < 4; count++)
        {
            await ForgotAsync(Mine);
        }

        Assert.Equal(3, Mail.Sent.Count);
        var refused = Assert.Single(App.Log.Events("reset link refused"));
        Assert.Equal("too_many_links", refused.GetProperty("reason").GetString());
        await Test.Database.ExecuteAsync(
            """
            UPDATE password_resets SET expires_at = now() - interval '1 second'
             WHERE id = (SELECT min(id) FROM password_resets)
            """
        );

        await ForgotAsync(Mine);

        Assert.Equal(4, Mail.Sent.Count);
    }

    [Fact]
    public async Task Stop_The_Sixth_Request_In_A_Minute_When_The_Caller_Is_The_Same()
    {
        for (var count = 0; count < 5; count++)
        {
            Assert.Equal(HttpStatusCode.Accepted, (await ForgotAsync(Unknown)).Status);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await ForgotAsync(Mine)).Status);
    }

    [Fact]
    public async Task Count_No_Link_When_Its_Mail_Failed()
    {
        Mail.Failure = "EAUTH";
        for (var count = 0; count < 3; count++)
        {
            Assert.Equal(HttpStatusCode.Accepted, (await ForgotAsync(Mine)).Status);
        }

        Assert.All(App.Log.Events("mail not sent"), line =>
            Assert.Equal("MailError EAUTH", line.GetProperty("error").GetString())
        );
        Mail.Failure = null;
        await ForgotAsync(Mine);
        Assert.Single(Mail.Sent);
    }

    [Fact]
    public async Task Keep_Running_When_The_Database_Fails_After_The_Answer()
    {
        await Test.Database.ExecuteAsync("ALTER TABLE password_resets RENAME TO zz_resets");
        try
        {
            Assert.Equal(HttpStatusCode.Accepted, (await ForgotAsync(Mine)).Status);
        }
        finally
        {
            await Test.Database.ExecuteAsync("ALTER TABLE zz_resets RENAME TO password_resets");
        }

        Assert.Single(App.Log.Events("reset link failed"));
        Assert.Equal(HttpStatusCode.OK, (await App.SendAsync("GET", "/api/health")).Status);
    }

    [Theory]
    [InlineData(Mine)]
    [InlineData(Unknown)]
    public async Task Say_The_Same_To_Every_Address_When_Mail_Is_Not_Set_Up(string email)
    {
        await App.DisposeAsync();
        App = await TestApp.StartAsync(Test, setup => setup with { Mail = new AppMail(null, ["SMTP_HOST"]) });

        var answer = await ForgotAsync(email);

        Assert.Equal(HttpStatusCode.Conflict, answer.Status);
        Assert.Equal("email_not_set_up", answer.Reason);
        Assert.DoesNotContain("SMTP_HOST", answer.Text, StringComparison.Ordinal);
    }
}
