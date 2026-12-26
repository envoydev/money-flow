using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0019Tests(EmptyTestDatabase test) : MigrationTest(test, 19)
{
    private const string Texts = "text_translations";

    private long _user;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
    }

    [Fact]
    public async Task Leave_The_Records_And_Balances_As_They_Were_When_It_Goes_Up_And_Down()
    {
        await RunAsync("UPDATE records SET label = 'ЗЗ-хлеб' WHERE id = $1", await AddRecordAsync(_user));
        await RunAsync(
            """
            INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
            VALUES ($1, '2026-11-16', '2026-12-15', 'pot', 'ЗЗ-банка', 900, 'UAH')
            """,
            _user
        );
        var before = await StoredAsync();

        await UpAsync();
        await AddAsync("ЗЗ-хлеб", "ЗЗ-хліб", _user);
        await DownAsync();

        Assert.Equal(before, await StoredAsync());
        await UpAsync();
        Assert.Equal("0", await CountAsync(Texts));
    }

    [Fact]
    public async Task Refuse_A_Second_Text_When_The_Original_Has_One()
    {
        await UpAsync();
        var other = await AddUserAsync("zz-other");
        await AddAsync("ЗЗ-хлеб", "ЗЗ-хліб", _user);

        await RefusesAsync(UniqueViolation, () => AddAsync("ЗЗ-хлеб", "ЗЗ-булка", _user));
        await AddAsync("ЗЗ-хлеб", "ЗЗ-булка", other);
        await AddAsync("ЗЗ-хлеб ", "ЗЗ-хліб", _user);
    }

    [Theory]
    [InlineData(0, "ЗЗ-хліб")]
    [InlineData(501, "ЗЗ-хліб")]
    [InlineData(7, "")]
    [InlineData(7, "ЗЗ-хліб ")]
    public async Task Refuse_A_Text_When_It_Is_Empty_Untrimmed_Or_Too_Long(int length, string text)
    {
        await UpAsync();

        await RefusesAsync(CheckViolation, () => AddAsync(new string('х', length), text, _user));
    }

    [Fact]
    public async Task Take_The_Longest_Texts_When_They_Are_Allowed()
    {
        await UpAsync();

        Assert.Equal(1, await AddAsync(new string('х', 500), new string('х', 200), _user));
        await RefusesAsync(CheckViolation, () => AddAsync("ЗЗ-хлеб", new string('х', 201), _user));
    }

    private Task<int> AddAsync(string original, string text, long owner) =>
        RunAsync("INSERT INTO text_translations (user_id, original, uk) VALUES ($1, $2, $3)", owner, original, text);

    private async Task<string> StoredAsync() =>
        await RowsAsync("SELECT * FROM records") + await RowsAsync("SELECT * FROM balances");
}
