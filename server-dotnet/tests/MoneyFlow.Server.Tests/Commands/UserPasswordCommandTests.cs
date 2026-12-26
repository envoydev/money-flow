using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class UserPasswordCommandTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private const string NewPassword = "ZZ-a brand new pass";

    private TestUser _alice = null!;
    private TestUser _bob = null!;

    private SessionStore Sessions => new(test.Database);

    public async ValueTask InitializeAsync()
    {
        await test.ClearUsersAsync();
        _alice = await TestUsers.AddAsync(test.Database, "alice");
        _bob = await TestUsers.AddAsync(test.Database, "bob");
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task End_Every_Session_When_The_Password_Changes()
    {
        var phone = await SignInAsync(_alice);
        var laptop = await SignInAsync(_alice);
        var other = await SignInAsync(_bob);

        var run = await ChangeAsync("Alice", NewPassword, NewPassword);

        Assert.Equal((0, "password of alice changed, 2 sessions ended"), (run.Code, run.Text));
        Assert.True(PasswordHash.Verify(await HashOfAsync(_alice), NewPassword));
        Assert.Null(await Sessions.FindActiveAsync(phone));
        Assert.Null(await Sessions.FindActiveAsync(laptop));
        Assert.NotNull(await Sessions.FindActiveAsync(other));
    }

    [Fact]
    public async Task Remove_The_Email_Of_That_User_When_The_Password_Changes()
    {
        await AddEmailAsync(_alice, "zz-a@example.test");
        await AddEmailAsync(_bob, "zz-b@example.test");

        var run = await ChangeAsync("alice", NewPassword, NewPassword);

        Assert.Equal(
            ["password of alice changed, 0 sessions ended", "the email of alice is removed, save it again in Settings"],
            run.Out
        );
        Assert.Equal(
            [_bob.Id],
            await test.Database.QueryAsync("SELECT user_id FROM user_emails", row => row.Number("user_id"))
        );
    }

    [Fact]
    public async Task Give_No_Session_When_The_Login_Checked_The_Old_Password()
    {
        var old = await Sessions.FindLoginUserAsync("alice");
        Assert.NotNull(old);

        await ChangeAsync("alice", NewPassword, NewPassword);

        Assert.Null(await Sessions.CreateAsync(old));
    }

    [Fact]
    public async Task Give_No_Session_When_The_Login_Arrives_While_The_Password_Changes()
    {
        var old = await Sessions.FindLoginUserAsync("alice");
        Assert.NotNull(old);

        var late = await test.Database.InTransactionAsync(async session =>
        {
            await PasswordStore.ReplaceAsync(
                session,
                new PasswordChange(_alice.Id, "ZZ-new hash", KeptSessionId: null)
            );
            var waiting = Sessions.CreateAsync(old);
            await test.WaitForLockAsync();

            return new { Waiting = waiting };
        });

        Assert.Null(await late.Waiting);
    }

    [Fact]
    public async Task Change_Nothing_When_The_User_Is_Unknown()
    {
        var before = await HashOfAsync(_alice);

        var run = await ChangeAsync("nobody", NewPassword, NewPassword);

        Assert.Equal((1, "no user nobody"), (run.Code, run.Text));
        Assert.Equal(before, await HashOfAsync(_alice));
    }

    [Theory]
    [InlineData("short pass", "short pass", "password must be at least 12 characters")]
    [InlineData(NewPassword, "ZZ-another pass", "passwords do not match")]
    public async Task Keep_The_Password_And_Its_Sessions_When_The_New_One_Is_Refused(
        string first,
        string second,
        string refusal
    )
    {
        var token = await SignInAsync(_alice);
        var before = await HashOfAsync(_alice);

        var run = await ChangeAsync("alice", first, second);

        Assert.Equal((1, refusal), (run.Code, run.Text));
        Assert.Equal(before, await HashOfAsync(_alice));
        Assert.NotNull(await Sessions.FindActiveAsync(token));
    }

    [Fact]
    public async Task Explain_Itself_When_There_Is_No_Name()
    {
        var run = await CommandRun.AskingAsync(test.Database, (tools, ask) =>
            UserPasswordCommand.RunAsync([], tools, ask)
        );

        Assert.Equal((1, "usage: money-flow user:password <username>"), (run.Code, run.Text));
    }

    [Fact]
    public async Task Never_Print_The_Password_When_It_Changes()
    {
        var run = await ChangeAsync("alice", NewPassword, NewPassword);

        Assert.DoesNotContain(NewPassword, run.Text, StringComparison.Ordinal);
    }

    private Task<CommandRun> ChangeAsync(string username, params string[] answers) =>
        CommandRun.AskingAsync(
            test.Database,
            (tools, ask) => UserPasswordCommand.RunAsync([username], tools, ask),
            answers
        );

    private async Task<string> HashOfAsync(TestUser user) =>
        (await Sessions.FindLoginUserAsync(user.Username))?.PasswordHash ?? string.Empty;

    private async Task<string> SignInAsync(TestUser user)
    {
        var found = await Sessions.FindLoginUserAsync(user.Username);
        Assert.NotNull(found);
        var issued = await Sessions.CreateAsync(found);
        Assert.NotNull(issued);

        return issued.Token;
    }

    private Task<int> AddEmailAsync(TestUser user, string email) =>
        test.Database.ExecuteAsync(
            "INSERT INTO user_emails (user_id, email, confirmed_at) VALUES ($1, $2, now())",
            user.Id,
            email
        );
}
