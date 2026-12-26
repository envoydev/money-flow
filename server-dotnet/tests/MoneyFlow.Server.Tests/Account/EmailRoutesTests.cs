using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Account;

public sealed class EmailRoutesTests(TestDatabase test) : EmailTestBase(test)
{
    [Fact]
    public async Task Send_A_Link_And_Wait_When_An_Email_Is_Saved()
    {
        var answer = await SaveAsync(Alice, Mine);

        Assert.Equal(
            """{"email":null,"waitingEmail":"zz-a@example.test","mail":{"ready":true,"missingKeys":[]},"link":"sent"}""",
            answer.Text
        );
        var mail = Assert.Single(Mail.Sent);
        Assert.Equal(Mine, mail.To);
        Assert.Equal("Confirm your email for Money Flow", mail.Subject);
        Assert.StartsWith(
            $"{FakeMail.AppUrl}/confirm-email#",
            FakeMail.LinkIn(mail).ToString(),
            StringComparison.Ordinal
        );
        Assert.Equal(HttpStatusCode.NoContent, (await ConfirmAsync(Alice, FakeMail.TokenIn(mail))).Status);
        await AssertEmailsAsync(Alice, Mine, null);
    }

    [Fact]
    public async Task Write_The_Mail_In_Ukrainian_When_The_Page_Is_Ukrainian()
    {
        await SaveAsync(Alice, Mine, language: "uk");

        Assert.Equal("Підтвердьте свою електронну пошту для Money Flow", Mail.Sent[0].Subject);
        Assert.Contains("24 години", Mail.Sent[0].Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Refuse_The_Link_When_It_Was_Used()
    {
        await SaveAndConfirmAsync(Alice, Mine);

        var again = await ConfirmAsync(Alice, FakeMail.TokenIn(Mail.Sent[0]));

        Assert.Equal(HttpStatusCode.BadRequest, again.Status);
        Assert.Equal("link_invalid", again.Reason);
    }

    [Fact]
    public async Task Refuse_The_Link_When_24_Hours_Are_Over()
    {
        await SaveAsync(Alice, Mine);
        var hours = await Test.Database.QueryAsync(
            "SELECT round(extract(epoch FROM confirm_expires_at - now()) / 3600)::int AS hours FROM user_emails",
            row => row.Number("hours")
        );
        Assert.Equal([24], hours);
        await EndLinksAsync();

        Assert.Equal("link_invalid", (await ConfirmAsync(Alice, FakeMail.TokenIn(Mail.Sent[0]))).Reason);
        await AssertEmailsAsync(Alice, null, Mine);
    }

    [Fact]
    public async Task Refuse_The_Link_When_It_Is_Of_Another_User()
    {
        await SaveAsync(Alice, Mine);

        Assert.Equal("link_invalid", (await ConfirmAsync(Bob, FakeMail.TokenIn(Mail.Sent[0]))).Reason);
        await AssertEmailsAsync(Bob, null, null);
        await AssertEmailsAsync(Alice, null, Mine);
    }

    [Fact]
    public async Task Keep_The_Confirmed_Email_When_The_Link_Of_The_New_One_Waits()
    {
        await SaveAndConfirmAsync(Alice, Mine);

        await SaveAsync(Alice, Other);
        await AssertEmailsAsync(Alice, Mine, Other);

        await ConfirmAsync(Alice, FakeMail.TokenIn(Mail.Sent[^1]));
        await AssertEmailsAsync(Alice, Other, null);
        Assert.Equal(1, await CountEmailsAsync());
    }

    [Theory]
    [InlineData("zz-a@example.test")]
    [InlineData("ZZ-A@example.test")]
    public async Task Send_No_Link_When_The_Confirmed_Email_Is_Saved_Again(string again)
    {
        await SaveAndConfirmAsync(Alice, Mine);
        await SaveAsync(Alice, Other);

        var answer = await SaveAsync(Alice, again);

        Assert.Equal("not_needed", LinkOf(answer));
        Assert.Equal(2, Mail.Sent.Count);
        await AssertEmailsAsync(Alice, again, null);
    }

    [Fact]
    public async Task Refuse_With_No_Error_In_The_Database_When_Another_User_Has_The_Email()
    {
        await SaveAndConfirmAsync(Bob, Other);
        await SaveAsync(Alice, Mine);

        var answer = await SaveAsync(Alice, "ZZ-B@EXAMPLE.TEST");

        Assert.Equal(HttpStatusCode.Conflict, answer.Status);
        Assert.Equal("email_taken", answer.Reason);
        // A unique violation would be named here, and would have put the address into the log of PostgreSQL.
        var refusal = Assert.Single(App.Log.Events("request refused"));
        Assert.False(refusal.TryGetProperty("constraint", out _));
        await AssertEmailsAsync(Alice, null, Mine);
        Assert.Equal(HttpStatusCode.NoContent, (await ConfirmAsync(Alice, FakeMail.TokenIn(Mail.Sent[^1]))).Status);
    }

    [Fact]
    public async Task Take_The_Email_Over_When_The_Link_Of_Another_User_Has_Ended()
    {
        await SaveAsync(Bob, Other);
        Assert.Equal("email_taken", (await SaveAsync(Alice, Other)).Reason);
        await EndLinksAsync();

        Assert.Equal("sent", LinkOf(await SaveAsync(Alice, Other)));
        await AssertEmailsAsync(Bob, null, null);
    }

    [Fact]
    public async Task End_The_Earlier_Links_When_An_Email_Is_Saved_Again()
    {
        await SaveAsync(Alice, Mine);
        await SaveAsync(Alice, Other);
        await SaveAsync(Alice, Other);

        string[] tokens = [.. Mail.Sent.Select(FakeMail.TokenIn)];
        Assert.Equal("link_invalid", (await ConfirmAsync(Alice, tokens[0])).Reason);
        Assert.Equal("link_invalid", (await ConfirmAsync(Alice, tokens[1])).Reason);
        Assert.Equal(HttpStatusCode.NoContent, (await ConfirmAsync(Alice, tokens[2])).Status);
        await AssertEmailsAsync(Alice, Other, null);
    }

    [Fact]
    public async Task Leave_One_Waiting_Email_When_Two_Are_Saved_At_Once()
    {
        var both = await Task.WhenAll(SaveAsync(Alice, Mine), SaveAsync(Alice, Other));

        Assert.All(both, answer => Assert.Equal(HttpStatusCode.OK, answer.Status));
        Assert.Equal(1, await CountEmailsAsync());
    }

    [Theory]
    [InlineData("")]
    [InlineData("zz-a")]
    [InlineData("zz-a@example")]
    [InlineData("zz a@example.test")]
    [InlineData("zz-a@example.test\nBcc: zz-b@example.test")]
    [InlineData("zz-ї@example.test")]
    [InlineData(null)]
    public async Task Refuse_When_The_Email_Is_None(string? email)
    {
        var answer = await SaveAsync(Alice, email ?? $"{new string('a', 243)}@example.test");

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
        Assert.Equal("email_invalid", answer.Reason);
        Assert.Equal(0, await CountEmailsAsync());
    }

    [Fact]
    public async Task Take_The_Email_When_It_Has_Spaces_Around_It()
    {
        await SaveAsync(Alice, $" {Mine} ");

        await AssertEmailsAsync(Alice, null, Mine);
    }

    [Fact]
    public async Task Remove_Both_Emails_When_The_User_Asks()
    {
        await SaveAndConfirmAsync(Alice, Mine);
        await SaveAsync(Alice, Other);
        await SaveAsync(Bob, "zz-c@example.test");

        Assert.Equal(HttpStatusCode.NoContent, (await Alice.SendAsync("DELETE", "/api/account/email")).Status);

        await AssertEmailsAsync(Alice, null, null);
        await AssertEmailsAsync(Bob, null, "zz-c@example.test");
        Assert.Equal("link_invalid", (await ConfirmAsync(Alice, FakeMail.TokenIn(Mail.Sent[1]))).Reason);
        Assert.Single(App.Log.Events("email removed"));
    }

    private Task<int> EndLinksAsync() =>
        Test.Database.ExecuteAsync("UPDATE user_emails SET confirm_expires_at = now() - interval '1 second'");
}
