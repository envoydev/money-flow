using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0003Tests(EmptyTestDatabase test) : MigrationTest(test, 3)
{
    private const string Seeded = "EUR 2, UAH 2, USD 2";

    [Fact]
    public async Task Seed_Three_Currencies_When_Applied()
    {
        await UpAsync();

        Assert.Equal(Seeded, await CurrenciesAsync());
    }

    [Fact]
    public async Task Change_Nothing_When_The_File_Runs_Again()
    {
        await UpAsync();
        var file = Directory
            .EnumerateFiles(Path.Combine(AppContext.BaseDirectory, "migrations"), "0003_*.up.sql")
            .Single();

        await RunAsync(await File.ReadAllTextAsync(file, TestContext.Current.CancellationToken));

        Assert.Equal(Seeded, await CurrenciesAsync());
    }

    [Fact]
    public async Task Go_Down_And_Up_When_Asked()
    {
        await UpAsync();
        await DownAsync();
        Assert.Equal(string.Empty, await CurrenciesAsync());

        await UpAsync();

        Assert.Equal(Seeded, await CurrenciesAsync());
    }

    [Fact]
    public async Task Refuse_To_Go_Down_When_A_Record_Uses_A_Code()
    {
        await UpAsync();
        await AddRecordAsync(await AddUserAsync());

        await RefusesAsync(StillUsed, DownAsync);
        Assert.Equal(Seeded, await CurrenciesAsync());
    }

    private Task<string> CurrenciesAsync() =>
        TextAsync("SELECT string_agg(code || ' ' || exponent, ', ' ORDER BY code) FROM currencies");
}
