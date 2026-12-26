using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0013Tests(EmptyTestDatabase test) : MigrationTest(test, 13)
{
    private const string Categories = "SELECT * FROM categories";

    private long _user;
    private long _category;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
        _category = await IdAsync("INSERT INTO categories (user_id, name) VALUES ($1, 'savings:ZZ-car')", _user);
    }

    [Fact]
    public async Task Leave_The_Categories_As_They_Were_When_It_Goes_Up_And_Down()
    {
        var before = await RowsAsync(Categories);

        await UpAsync();
        await AddGoalAsync(500_000, _user);
        await DownAsync();

        Assert.Equal(before, await RowsAsync(Categories));
        await UpAsync();
        Assert.Equal("0", await CountAsync("savings_goals"));
    }

    [Fact]
    public async Task Refuse_A_Goal_When_It_Is_Nothing_Or_The_Second_Or_Of_Another_User()
    {
        await UpAsync();
        var other = await AddUserAsync("zz-other");

        await RefusesAsync(CheckViolation, () => AddGoalAsync(0, _user));
        await RefusesAsync(UnknownReference, () => AddGoalAsync(100, other));
        await AddGoalAsync(100, _user);
        await RefusesAsync(UniqueViolation, () => AddGoalAsync(200, _user));
    }

    private Task<int> AddGoalAsync(long target, long owner) =>
        RunAsync(
            "INSERT INTO savings_goals (user_id, category_id, currency, target_minor) VALUES ($1, $2, 'UAH', $3)",
            owner,
            _category,
            target
        );
}
