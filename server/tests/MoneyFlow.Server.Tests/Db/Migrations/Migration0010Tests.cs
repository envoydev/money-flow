using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0010Tests(EmptyTestDatabase test) : MigrationTest(test, 10)
{
    private long _user;
    private long _category;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await UpAsync();
        _user = await AddUserAsync();
        _category = await IdAsync("INSERT INTO categories (user_id, name) VALUES ($1, 'ZZ-Car')", _user);
    }

    [Fact]
    public async Task Refuse_A_Second_Plan_When_Month_Category_And_Currency_Are_The_Same()
    {
        await PlanAsync("2026-12-01", 500_000);

        await RefusesAsync(UniqueViolation, () => PlanAsync("2026-12-01", 1));
        Assert.Equal(1, await PlanAsync("2026-12-01", 100, "USD"));
        Assert.Equal(1, await PlanAsync("2027-01-01", 500_000));
    }

    [Theory]
    [InlineData("2026-12-01", 0)]
    [InlineData("2026-12-01", -5)]
    [InlineData("2026-12-15", 100)]
    public async Task Refuse_A_Plan_When_The_Amount_Or_The_Month_Is_Wrong(string month, long amount) =>
        await RefusesAsync(CheckViolation, () => PlanAsync(month, amount));

    [Fact]
    public async Task Refuse_A_Plan_When_The_Category_Is_Of_Another_User()
    {
        var other = await AddUserAsync("zz-other");

        await RefusesAsync(UnknownReference, () => PlanAsync("2026-12-01", 100, owner: other));
    }

    [Fact]
    public async Task Keep_A_Category_When_A_Plan_Names_It()
    {
        await PlanAsync("2026-12-01", 100);

        await RefusesAsync(StillUsed, () => RunAsync("DELETE FROM categories WHERE id = $1", _category));
    }

    [Fact]
    public async Task Go_Down_And_Up_When_Asked()
    {
        await DownAsync();
        Assert.DoesNotContain("category_plans", await TablesAsync());

        await UpAsync();

        Assert.Equal(1, await PlanAsync("2026-12-01", 100));
    }

    private Task<int> PlanAsync(string month, long amount, string currency = "UAH", long? owner = null) =>
        RunAsync(
            """
            INSERT INTO category_plans (user_id, category_id, period_month, currency, amount_minor)
            VALUES ($1, $2, $3, $4, $5)
            """,
            owner ?? _user,
            _category,
            month,
            currency,
            amount
        );
}
