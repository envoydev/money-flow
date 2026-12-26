using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Account;

/// <summary>A user with a confirmed email and a fake mail sender; no private text of a test may be in its log.</summary>
public abstract class ResetTestBase(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    protected const string Mine = "zz-a@example.test";
    protected const string Unknown = "zz-none@example.test";
    protected const string NewPassword = "another test password";

    private static readonly string[] Outcomes =
    [
        "reset link sent",
        "reset link refused",
        "reset link failed",
        "mail not sent",
    ];

    private protected FakeMail Mail { get; } = new();

    private protected TestDatabase Test { get; } = test;

    private protected TestApp App { get; set; } = null!;

    private protected TestUser Alice { get; private set; } = null!;

    public async ValueTask InitializeAsync()
    {
        await Test.ClearUsersAsync();
        Alice = await TestUsers.AddAsync(Test.Database, "alice");
        await Test.Database.ExecuteAsync(
            "INSERT INTO user_emails (user_id, email, confirmed_at) VALUES ($1, $2, now())",
            Alice.Id,
            Mine
        );
        App = await TestApp.StartAsync(Test, setup => setup with { Mail = Mail.Setup });
    }

    public async ValueTask DisposeAsync()
    {
        await App.DisposeAsync();
        var log = App.Log.Text;
        string[] secrets =
        [
            TestUsers.Password,
            NewPassword,
            "xxxxxxxxxxx",
            "@example",
            .. Mail.Sent.Select(FakeMail.TokenIn),
        ];
        Assert.All(secrets, secret => Assert.DoesNotContain(secret, log, StringComparison.OrdinalIgnoreCase));
        GC.SuppressFinalize(this);
    }

    private protected int CountOutcomes() => Outcomes.Sum(message => App.Log.Events(message).Count);

    private protected Task<TestAnswer> AskAsync(string email, string language = "en") =>
        App.SendAsync("POST", "/api/auth/password/forgot", new { email, language }, ("Host", "other.example.test"));

    /// <summary>The answer comes before the work, so this waits for the line that ends the work.</summary>
    private protected async Task<TestAnswer> ForgotAsync(string email, string language = "en")
    {
        var before = CountOutcomes();
        var answer = await AskAsync(email, language);
        if (answer.Status == HttpStatusCode.Accepted)
        {
            await WaitForOutcomesAsync(before + 1);
        }

        return answer;
    }

    private protected async Task WaitForOutcomesAsync(int count)
    {
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (CountOutcomes() < count)
        {
            await Task.Delay(5, limit.Token);
        }

        Assert.Equal(count, CountOutcomes());
    }

    private protected Task<TestAnswer> ResetAsync(string token, string newPassword = NewPassword) =>
        App.SendAsync("POST", "/api/auth/password/reset", new { token, newPassword });

    private protected async Task<HttpStatusCode> LoginAsync(string password) =>
        (await App.SendAsync("POST", "/api/auth/login", new { username = "alice", password })).Status;
}
