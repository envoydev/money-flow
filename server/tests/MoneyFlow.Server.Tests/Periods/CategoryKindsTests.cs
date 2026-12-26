using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Periods;

public sealed class CategoryKindsTests(TestDatabase test) : IClassFixture<TestDatabase>
{
    [Fact]
    public void Sort_Sheets_Then_Pots_Savings_And_Others_When_They_Are_Mixed()
    {
        NamedKind[] mixed =
        [
            new(null, CategoryKind.None),
            new("ZZ-b", CategoryKind.Custom),
            new("savings:a", CategoryKind.Savings),
            new("daily", CategoryKind.Sheet),
            new("ZZ-a", CategoryKind.Custom),
            new("pot:b", CategoryKind.Pot),
            new("income", CategoryKind.Sheet),
            new("їжа", CategoryKind.Custom),
        ];

        var sorted = mixed.Order(CategoryKinds.Order).Select(category => category.Name);

        Assert.Equal(["income", "daily", "pot:b", "savings:a", "ZZ-a", "ZZ-b", "їжа", null], sorted);
    }

    [Theory]
    [InlineData("income", CategoryKind.Sheet)]
    [InlineData("cash_ledger", CategoryKind.Sheet)]
    [InlineData("pot:ZZ", CategoryKind.Pot)]
    [InlineData("savings:ZZ", CategoryKind.Savings)]
    [InlineData("ZZ", CategoryKind.Custom)]
    public async Task Name_The_Kind_As_Postgres_When_It_Computes_It(string name, object kind)
    {
        var kinds = await test.Database.QueryAsync(
            "SELECT category_kind($1) AS kind",
            row => CategoryKinds.Parse(row.Text("kind")),
            name
        );

        Assert.Equal([(CategoryKind)kind], kinds);
    }

    [Theory]
    [InlineData("pot", null, true)]
    [InlineData("NOT_COUNTED", "ZZ", true)]
    [InlineData("daily", "daily", true)]
    [InlineData("daily", "income", false)]
    [InlineData("daily", null, false)]
    [InlineData("ZZ", "ZZ", false)]
    public async Task Hide_A_Label_When_It_Is_A_Flag_Or_The_Old_Category_Name(string tag, string? category, bool hidden)
    {
        var sql = $"SELECT {CategoryKinds.HiddenTagSql("$1::text", "$2::text")} AS hidden";

        Assert.Equal([hidden], await test.Database.QueryAsync(sql, row => row.Flag("hidden"), tag, category));
    }
}
