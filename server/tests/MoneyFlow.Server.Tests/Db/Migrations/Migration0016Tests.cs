using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0016Tests(EmptyTestDatabase test) : MigrationTest(test, 16)
{
    private const string NoName = """[{"name_uk":null}]""";

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        var user = await AddUserAsync();
        await RunAsync("INSERT INTO categories (user_id, name) VALUES ($1, 'ZZ-food')", user);
        await RunAsync("INSERT INTO tags (user_id, name) VALUES ($1, 'ZZ-car')", user);
    }

    [Theory]
    [InlineData("categories")]
    [InlineData("tags")]
    public async Task Leave_The_Names_As_They_Were_When_It_Goes_Up_And_Down(string table)
    {
        var before = await RowsAsync($"SELECT * FROM {table}");

        await UpAsync();
        Assert.Equal(NoName, await RowsAsync($"SELECT name_uk FROM {table}"));
        await RunAsync($"UPDATE {table} SET name_uk = 'ЗЗ-Їжа'");
        await DownAsync();

        Assert.Equal(before, await RowsAsync($"SELECT * FROM {table}"));
        await UpAsync();
        Assert.Equal(NoName, await RowsAsync($"SELECT name_uk FROM {table}"));
    }

    [Theory]
    [InlineData("categories")]
    [InlineData("tags")]
    public async Task Refuse_A_Ukrainian_Name_When_It_Is_Empty_Untrimmed_Or_Too_Long(string table)
    {
        await UpAsync();

        foreach (var name in new[] { "", " ", " ЗЗ", "ЗЗ ", new string('ї', 61) })
        {
            await RefusesAsync(CheckViolation, () => RunAsync($"UPDATE {table} SET name_uk = $1", name));
        }
    }

    [Theory]
    [InlineData("categories")]
    [InlineData("tags")]
    public async Task Take_A_Ukrainian_Name_When_It_Has_60_Characters(string table)
    {
        await UpAsync();

        Assert.Equal(1, await RunAsync($"UPDATE {table} SET name_uk = $1", new string('ї', 60)));
    }
}
