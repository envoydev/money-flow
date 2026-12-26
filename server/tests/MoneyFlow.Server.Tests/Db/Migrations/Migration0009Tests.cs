using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0009Tests(EmptyTestDatabase test) : MigrationTest(test, 9)
{
    private long _user;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
    }

    [Fact]
    public async Task Merge_Labels_Into_The_Most_Used_Spelling_When_Three_Have_One_Name()
    {
        var winner = await AddNameAsync("tags", "ZZ-Inv");
        var lower = await AddNameAsync("tags", "zz-inv");
        var upper = await AddNameAsync("tags", "ZZ-INV");
        long[] records =
        [
            await AddAsync(null, winner),
            await AddAsync(null, winner, lower),
            await AddAsync(null, lower, upper),
        ];

        await UpAsync();

        Assert.Equal("ZZ-Inv", await NamesAsync("tags"));
        foreach (var record in records)
        {
            Assert.Equal("ZZ-Inv", await LabelsOfAsync(record));
        }
    }

    [Fact]
    public async Task Merge_Cyrillic_Labels_When_Only_The_Case_Differs()
    {
        var upper = await AddNameAsync("tags", "ZZ-Ґрант");
        var lower = await AddNameAsync("tags", "zz-ґрант");
        await AddAsync(null, upper);
        await AddAsync(null, upper);
        await AddAsync(null, lower);

        await UpAsync();

        Assert.Equal("ZZ-Ґрант", await NamesAsync("tags"));
    }

    [Fact]
    public async Task Move_The_Records_When_Their_Category_Loses()
    {
        var winner = await AddNameAsync("categories", "ZZ-Car");
        var loser = await AddNameAsync("categories", "zz-car");
        await AddAsync(winner);
        await AddAsync(winner);
        var moved = await AddAsync(loser);

        await UpAsync();

        Assert.Equal("ZZ-Car", await NamesAsync("categories"));
        const string Category =
            "SELECT c.name FROM records r JOIN categories c ON c.id = r.category_id WHERE r.id = $1";
        Assert.Equal("ZZ-Car", await TextAsync(Category, moved));
    }

    [Fact]
    public async Task Keep_The_Sheet_Spelling_When_Another_Has_More_Records()
    {
        var typed = await AddNameAsync("categories", "Daily");
        var sheet = await AddNameAsync("categories", "daily");
        await AddAsync(typed);
        await AddAsync(typed);
        await AddAsync(typed);
        await AddAsync(sheet);

        await UpAsync();

        Assert.Equal("daily", await NamesAsync("categories"));
    }

    [Fact]
    public async Task Take_The_Sheet_Spelling_When_The_Category_Has_Another()
    {
        await AddNameAsync("categories", "Daily");

        await UpAsync();

        Assert.Equal("daily", await NamesAsync("categories"));
    }

    [Fact]
    public async Task Refuse_A_Second_Spelling_When_Applied()
    {
        await AddNameAsync("tags", "ZZ-Inv");

        await UpAsync();

        await RefusesAsync(UniqueViolation, () => AddNameAsync("tags", "zz-INV"));
        await AddNameAsync("categories", "ZZ-Car");
        await RefusesAsync(UniqueViolation, () => AddNameAsync("categories", "zz-car"));
    }

    [Fact]
    public async Task Go_Down_And_Up_When_Asked()
    {
        await AddNameAsync("tags", "ZZ-Inv");
        await UpAsync();

        await DownAsync();
        await AddNameAsync("tags", "zz-inv");
        await RunAsync("DELETE FROM tags WHERE name = 'zz-inv'");
        await UpAsync();

        Assert.Equal("ZZ-Inv", await NamesAsync("tags"));
    }

    private Task<long> AddNameAsync(string table, string name) =>
        IdAsync($"INSERT INTO {table} (user_id, name) VALUES ($1, $2)", _user, name);

    private Task<string> NamesAsync(string table) =>
        TextAsync($"SELECT string_agg(name, ', ' ORDER BY name) FROM {table} WHERE user_id = $1", _user);

    private Task<string> LabelsOfAsync(long record) =>
        TextAsync(
            """
            SELECT string_agg(t.name, ', ' ORDER BY t.name)
              FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id WHERE rt.record_id = $1
            """,
            record
        );

    private async Task<long> AddAsync(long? category, params long[] labels)
    {
        var record = await AddRecordAsync(_user);
        await RunAsync("UPDATE records SET category_id = $2 WHERE id = $1", record, category);
        await RunAsync(
            "INSERT INTO record_tags (user_id, record_id, tag_id) SELECT $1, $2, unnest($3::bigint[])",
            _user,
            record,
            labels
        );

        return record;
    }
}
