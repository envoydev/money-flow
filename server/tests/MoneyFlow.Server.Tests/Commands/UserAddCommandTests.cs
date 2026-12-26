using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class UserAddCommandTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private const string Password = "a long enough pass";

    public async ValueTask InitializeAsync() => await test.ClearUsersAsync();

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task Add_A_User_In_Lower_Case_When_The_Passwords_Match()
    {
        var run = await AddAsync("Alice", Password, Password);

        Assert.Equal((0, "user alice created (1 users)"), (run.Code, run.Text));
        var user = await new SessionStore(test.Database).FindLoginUserAsync("alice");
        Assert.NotNull(user);
        Assert.Equal("alice", user.User.Name);
        Assert.True(PasswordHash.Verify(user.PasswordHash, Password));
    }

    [Fact]
    public async Task Refuse_The_Name_When_It_Is_Taken()
    {
        await AddAsync("alice", Password, Password);

        var run = await AddAsync("alice", "another long pass", "another long pass");

        Assert.Equal((1, "username taken"), (run.Code, run.Text));
    }

    [Fact]
    public async Task Ask_For_No_Password_When_The_Name_Is_Wrong()
    {
        var asked = false;
        var run = await CommandRun.OfAsync(test.Database, tools =>
            UserAddCommand.RunAsync(["Bad Name!"], tools, _ =>
            {
                asked = true;

                return Password;
            })
        );

        Assert.Equal((1, false), (run.Code, asked));
        Assert.Equal(["usage: money-flow user:add <username> (3-32 of a-z, 0-9, ., _, -)"], run.Err);
    }

    [Theory]
    [InlineData(11, 11, "password must be at least 12 characters")]
    [InlineData(257, 257, "password must be at most 256 characters")]
    [InlineData(18, 19, "passwords do not match")]
    public async Task Refuse_The_Password_When_It_Breaks_A_Rule(int length, int againLength, string refusal)
    {
        var run = await AddAsync("bob", new string('x', length), new string('x', againLength));

        Assert.Equal((1, refusal), (run.Code, run.Text));
        Assert.Null(await new SessionStore(test.Database).FindLoginUserAsync("bob"));
    }

    [Fact]
    public async Task Never_Print_The_Password_When_A_User_Is_Added()
    {
        var run = await AddAsync("carol", Password, Password);

        Assert.DoesNotContain(Password, run.Text, StringComparison.Ordinal);
    }

    private Task<CommandRun> AddAsync(string username, params string[] answers) =>
        CommandRun.AskingAsync(test.Database, (tools, ask) => UserAddCommand.RunAsync([username], tools, ask), answers);
}
