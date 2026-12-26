using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0020Tests(EmptyTestDatabase test) : MigrationTest(test, 20)
{
    private const string Resets = "password_resets";

    private static readonly byte[] Hash = HashOf(32, 1);
    private static readonly byte[] OtherHash = HashOf(32, 2);

    private long _user;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
        await UpAsync();
    }

    [Fact]
    public async Task Leave_The_User_As_They_Were_When_It_Goes_Down_And_Up()
    {
        var before = await RowsAsync("SELECT * FROM users");
        await AddResetAsync(await ConfirmedAsync("a@zz.test", _user), Hash);

        await DownAsync();
        Assert.Equal(before, await RowsAsync("SELECT * FROM users"));
        await UpAsync();

        Assert.Equal("0", await CountAsync("user_emails"));
        Assert.Equal("0", await CountAsync(Resets));
    }

    [Fact]
    public async Task Refuse_An_Email_When_Another_User_Has_It_In_Any_Case()
    {
        var other = await AddUserAsync("zz-other");
        await ConfirmedAsync("a@zz.test", _user);

        await RefusesAsync(UniqueViolation, () => ConfirmedAsync("A@zz.test", other));
        await RefusesAsync(UniqueViolation, () => WaitingAsync("A@ZZ.test", Hash, other));
    }

    [Fact]
    public async Task Refuse_A_Second_Email_When_The_User_Has_One_Of_Its_Kind()
    {
        await ConfirmedAsync("a@zz.test", _user);
        await WaitingAsync("b@zz.test", Hash, _user);

        await RefusesAsync(UniqueViolation, () => ConfirmedAsync("c@zz.test", _user));
        await RefusesAsync(UniqueViolation, () => WaitingAsync("d@zz.test", OtherHash, _user));
    }

    [Theory]
    [InlineData("a@zz.test", 0)]
    [InlineData("a@zz.test", 31)]
    [InlineData("", 32)]
    public async Task Refuse_A_Waiting_Email_When_The_Email_Or_Its_Link_Is_Wrong(string email, int hashLength) =>
        await RefusesAsync(CheckViolation, () =>
            WaitingAsync(email, hashLength == 0 ? null : HashOf(hashLength, 1), _user)
        );

    [Fact]
    public async Task Refuse_An_Email_When_It_Has_255_Characters() =>
        await RefusesAsync(CheckViolation, () => WaitingAsync($"{new string('a', 247)}@zz.test", Hash, _user));

    [Fact]
    public async Task Refuse_A_Confirmed_Email_When_It_Still_Has_A_Link()
    {
        await WaitingAsync("a@zz.test", Hash, _user);

        await RefusesAsync(CheckViolation, () => RunAsync("UPDATE user_emails SET confirmed_at = now()"));
    }

    [Fact]
    public async Task Delete_The_Reset_Links_When_The_Email_Goes()
    {
        var email = await ConfirmedAsync("a@zz.test", _user);
        await AddResetAsync(email, Hash);

        await RunAsync("DELETE FROM user_emails WHERE id = $1", email);

        Assert.Equal("0", await CountAsync(Resets));
    }

    [Fact]
    public async Task Refuse_A_Reset_Hash_When_It_Is_There_Or_Of_Another_Length()
    {
        var email = await ConfirmedAsync("a@zz.test", _user);
        await AddResetAsync(email, Hash);

        await RefusesAsync(UniqueViolation, () => AddResetAsync(email, Hash));
        await RefusesAsync(CheckViolation, () => AddResetAsync(email, HashOf(33, 1)));
    }

    private static byte[] HashOf(int length, byte value) => [.. Enumerable.Repeat(value, length)];

    private Task<long> ConfirmedAsync(string email, long owner) =>
        IdAsync("INSERT INTO user_emails (user_id, email, confirmed_at) VALUES ($1, $2, now())", owner, email);

    private Task<long> WaitingAsync(string email, byte[]? hash, long owner) =>
        IdAsync(
            """
            INSERT INTO user_emails (user_id, email, confirm_hash, confirm_expires_at)
            VALUES ($1, $2, $3, now() + interval '1 day')
            """,
            owner,
            email,
            hash
        );

    private Task<int> AddResetAsync(long email, byte[] hash) =>
        RunAsync(
            """
            INSERT INTO password_resets (email_id, token_hash, expires_at)
            VALUES ($1, $2, now() + interval '30 minutes')
            """,
            email,
            hash
        );
}
