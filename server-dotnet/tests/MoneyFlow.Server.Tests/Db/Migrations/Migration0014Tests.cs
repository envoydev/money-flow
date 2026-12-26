using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0014Tests(EmptyTestDatabase test) : MigrationTest(test, 14)
{
    private const string Categories = "SELECT * FROM categories";
    private const string Icons = "SELECT icon FROM categories";
    private const string NoIcon = """[{"icon":null}]""";

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await RunAsync("INSERT INTO categories (user_id, name) VALUES ($1, 'ZZ-food')", await AddUserAsync());
    }

    [Fact]
    public async Task Leave_The_Categories_As_They_Were_When_It_Goes_Up_And_Down()
    {
        var before = await RowsAsync(Categories);

        await UpAsync();
        Assert.Equal(NoIcon, await RowsAsync(Icons));
        await RunAsync("UPDATE categories SET icon = 'cart-shopping'");
        await DownAsync();

        Assert.Equal(before, await RowsAsync(Categories));
        await UpAsync();
        Assert.Equal(NoIcon, await RowsAsync(Icons));
    }

    [Theory]
    [InlineData("Cart")]
    [InlineData("<svg>")]
    [InlineData("")]
    [InlineData("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")]
    public async Task Refuse_An_Icon_When_It_Is_No_Key(string icon)
    {
        await UpAsync();

        await RefusesAsync(CheckViolation, () => RunAsync("UPDATE categories SET icon = $1", icon));
    }
}
