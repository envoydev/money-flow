using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0002Tests(EmptyTestDatabase test) : MigrationTest(test, 2)
{
    [Fact]
    public async Task Add_The_Sessions_And_The_Login_When_Applied()
    {
        await UpAsync();

        Assert.Contains("sessions", await TablesAsync());
        var columns = await ColumnsAsync("users");
        Assert.Contains("password_hash", columns);
        Assert.Contains("username", columns);
    }

    [Fact]
    public async Task Change_Nothing_When_Applied_Again()
    {
        await UpAsync();
        var before = await ColumnsAsync("users");

        await UpAsync();

        Assert.Equal(before, await ColumnsAsync("users"));
    }

    [Fact]
    public async Task Go_Down_And_Up_When_Asked()
    {
        await UpAsync();
        await DownAsync();
        Assert.DoesNotContain("sessions", await TablesAsync());
        Assert.DoesNotContain("username", await ColumnsAsync("users"));

        await UpAsync();

        Assert.Contains("sessions", await TablesAsync());
        Assert.Contains("password_hash", await ColumnsAsync("users"));
    }

    [Fact]
    public async Task Refuse_A_Username_When_It_Breaks_The_Pattern()
    {
        await UpAsync();

        await RefusesAsync(CheckViolation, () => AddUserAsync("Bad Name!"));
    }
}
