using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Mail;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Account;

/// <summary>Two signed-in users and a fake mail sender; no private text of a test may be in its log.</summary>
public abstract class EmailTestBase(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    protected const string Wrong = "ZZ-wrong";
    protected const string Mine = "zz-a@example.test";
    protected const string Other = "zz-b@example.test";

    private protected FakeMail Mail { get; } = new();

    private protected TestDatabase Test { get; } = test;

    private protected TestApp App { get; private set; } = null!;

    private protected TestSession Alice { get; private set; } = null!;

    private protected TestSession Bob { get; private set; } = null!;

    public async ValueTask InitializeAsync()
    {
        await Test.ClearUsersAsync();
        var alice = await TestUsers.AddAsync(Test.Database, "alice");
        var bob = await TestUsers.AddAsync(Test.Database, "bob");
        App = await StartAsync(Mail.Setup);
        Alice = await TestSession.StartAsync(App, alice);
        Bob = await TestSession.StartAsync(App, bob);
    }

    public async ValueTask DisposeAsync()
    {
        await App.DisposeAsync();
        var log = App.Log.Text;
        string[] secrets = [TestUsers.Password, Wrong, "@example", .. Mail.Sent.Select(FakeMail.TokenIn)];
        Assert.All(secrets, secret => Assert.DoesNotContain(secret, log, StringComparison.OrdinalIgnoreCase));
        GC.SuppressFinalize(this);
    }

    private protected Task<TestApp> StartAsync(AppMail mail) =>
        TestApp.StartAsync(Test, setup => setup with { Mail = mail });

    private protected static Task<TestAnswer> SaveAsync(
        TestSession who,
        string email,
        string password = TestUsers.Password,
        string language = "en"
    ) =>
        who.SendAsync(
            "PUT",
            "/api/account/email",
            new
            {
                email,
                currentPassword = password,
                language,
            }
        );

    private protected static Task<TestAnswer> ConfirmAsync(TestSession who, string token) =>
        who.SendAsync("POST", "/api/account/email/confirm", new { token });

    private protected async Task SaveAndConfirmAsync(TestSession who, string email)
    {
        Assert.Equal("sent", LinkOf(await SaveAsync(who, email)));
        Assert.Equal(HttpStatusCode.NoContent, (await ConfirmAsync(who, FakeMail.TokenIn(Mail.Sent[^1]))).Status);
    }

    private protected static async Task AssertEmailsAsync(TestSession who, string? confirmed, string? waiting)
    {
        var answer = await who.SendAsync("GET", "/api/account/email");
        Assert.Equal(HttpStatusCode.OK, answer.Status);
        var body = JsonElement.Parse(answer.Text);
        Assert.Equal(confirmed, body.GetProperty("email").GetString());
        Assert.Equal(waiting, body.GetProperty("waitingEmail").GetString());
    }

    private protected static string? LinkOf(TestAnswer answer) =>
        JsonElement.Parse(answer.Text).GetProperty("link").GetString();

    private protected async Task<long> CountEmailsAsync() =>
        (await Test.Database.QueryAsync("SELECT count(*) AS n FROM user_emails", row => row.Number("n")))[0];
}
