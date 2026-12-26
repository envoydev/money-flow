using MoneyFlow.Server.Names;
using MoneyFlow.Server.Tests.TestSupport;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Tests.Names;

public sealed class NameStoreTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private long _alice;

    public async ValueTask InitializeAsync()
    {
        await test.ClearUsersAsync();
        _alice = (await TestUsers.AddAsync(test.Database, "alice")).Id;
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task Fold_As_PostgreSQL_Does_When_The_Letters_Are_Not_Latin()
    {
        string[] words = ["ҐЄІЇ", "ÀB", "ZZ-Інвест"];

        var folded = await test.Database.QueryAsync(
            "SELECT array_agg(lower(w) ORDER BY i) AS folded FROM unnest($1::text[]) WITH ORDINALITY AS u (w, i)",
            row => row.Texts("folded"),
            [words]
        );

        Assert.Equal(folded[0], words.Select(WebText.Lower));
    }

    [Fact]
    public async Task Store_One_Label_When_Two_Spellings_Come()
    {
        var ids = await NameStore.Labels.EnsureAsync(test.Database, _alice, ["ZZ-Food", "zz-food"]);

        Assert.Equal(["ZZ-Food"], await StoredAsync("tags"));
        Assert.Equal(["zz-food"], ids.Keys);
    }

    [Fact]
    public async Task Return_The_Stored_Category_When_The_Case_Is_Another()
    {
        var first = await NameStore.Categories.EnsureAsync(test.Database, _alice, ["ZZ-Car"]);
        var second = await NameStore.Categories.EnsureAsync(test.Database, _alice, ["ZZ-CAR"]);

        Assert.Equal(first["zz-car"], second["zz-car"]);
        Assert.Equal(first["zz-car"], await NameStore.Categories.FindAsync(test.Database, _alice, "zZ-cAR"));
        Assert.Equal(["ZZ-Car"], await StoredAsync("categories"));
    }

    [Theory]
    [InlineData("Daily", "daily")]
    [InlineData("Savings:ZZ-Car", "savings:ZZ-Car")]
    [InlineData("POT:ZZ-Cafe", "pot:ZZ-Cafe")]
    [InlineData("Pot", "pot")]
    [InlineData("ZZ-Savings:x", "ZZ-Savings:x")]
    public async Task Keep_The_Spelling_That_Says_The_Kind_When_A_Category_Is_Stored(string given, string kept)
    {
        await NameStore.Categories.EnsureAsync(test.Database, _alice, [given]);
        Assert.Equal([kept], await StoredAsync("categories"));

        await test.Database.ExecuteAsync("DELETE FROM categories");
        var added = await NameStore.Categories.AddAsync(test.Database, _alice, given);
        Assert.Equal((kept, true), (added.Name, added.Created));
    }

    [Fact]
    public async Task Return_Nothing_When_There_Are_No_Names() =>
        Assert.Empty(await NameStore.Categories.EnsureAsync(test.Database, _alice, []));

    [Fact]
    public async Task Make_One_Row_When_Two_Requests_Add_One_Name()
    {
        var added = await Task.WhenAll(
            Enumerable
                .Range(0, 8)
                .Select(i => NameStore.Labels.AddAsync(test.Database, _alice, i % 2 == 0 ? "ZZ-New" : "zz-new"))
        );

        Assert.Single(added, name => name.Created);
        Assert.Single(added.Select(name => name.Id).Distinct());
        Assert.Single(await StoredAsync("tags"));
    }

    private Task<IReadOnlyList<string>> StoredAsync(string table) =>
        test.Database.QueryAsync(
            $"SELECT name FROM {table} WHERE user_id = $1 ORDER BY name",
            row => row.Text("name"),
            _alice
        );
}
