using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0015Tests(EmptyTestDatabase test) : MigrationTest(test, 15)
{
    private const string EveryCategory = "SELECT * FROM categories ORDER BY id";

    private static readonly SortedDictionary<string, string> Kinds = new(StringComparer.Ordinal)
    {
        ["daily"] = "sheet",
        ["pot"] = "pot",
        ["pot:"] = "pot",
        ["pot:ZZ-cafe"] = "pot",
        ["savings:"] = "savings",
        ["savings:ZZ-Банк"] = "savings",
        ["ZZ-custom"] = "custom",
        ["potato"] = "custom",
        ["savings"] = "custom",
        ["Savings:ZZ-x"] = "custom",
        ["Income"] = "custom",
    };

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        await AddUserAsync();
    }

    [Fact]
    public async Task Give_Each_Name_Its_Kind_When_Applied()
    {
        await AddAsync(Kinds.Keys);

        await UpAsync();

        Assert.Equal(Lines(Kinds), await KindsAsync());
    }

    [Fact]
    public async Task Give_A_Category_Its_Kind_When_It_Is_New()
    {
        await UpAsync();

        await AddAsync(Kinds.Keys);

        Assert.Equal(Lines(Kinds), await KindsAsync());
    }

    [Fact]
    public async Task Know_Every_Sheet_Category_When_The_Server_Does()
    {
        await UpAsync();

        await AddAsync(CategoryKinds.Sheet);

        Assert.Equal(Lines(CategoryKinds.Sheet.Select(name => KeyValuePair.Create(name, "sheet"))), await KindsAsync());
    }

    [Fact]
    public async Task Follow_The_Name_When_It_Changes()
    {
        await UpAsync();
        await AddAsync(["ZZ-car"]);

        await RunAsync("UPDATE categories SET name = 'savings:ZZ-car'");

        Assert.Equal("savings:ZZ-car=savings", await KindsAsync());
        await RefusesAsync("428C9", () => RunAsync("UPDATE categories SET kind = 'pot'"));
    }

    [Fact]
    public async Task Leave_The_Categories_As_They_Were_When_It_Goes_Up_And_Down()
    {
        await AddAsync(Kinds.Keys);
        await RunAsync("UPDATE categories SET icon = 'cart-shopping' WHERE name = 'daily'");
        var before = await RowsAsync(EveryCategory);

        await UpAsync();
        await DownAsync();

        Assert.Equal(before, await RowsAsync(EveryCategory));
        await UpAsync();
        Assert.Equal(Lines(Kinds), await KindsAsync());
    }

    private static string Lines(IEnumerable<KeyValuePair<string, string>> kinds) =>
        string.Join(
            '\n',
            kinds.OrderBy(kind => kind.Key, StringComparer.Ordinal).Select(kind => $"{kind.Key}={kind.Value}")
        );

    private Task<string> KindsAsync() =>
        TextAsync("""SELECT string_agg(name || '=' || kind, E'\n' ORDER BY name COLLATE "C") FROM categories""");

    private Task<int> AddAsync(IEnumerable<string> names) =>
        RunAsync(
            "INSERT INTO categories (user_id, name) SELECT u.id, n FROM users AS u, unnest($1::text[]) AS n",
            names
        );
}
