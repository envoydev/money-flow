using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Db.Migrations;

public sealed class Migration0023Tests(EmptyTestDatabase test) : MigrationTest(test, 23)
{
    private long _user;
    private long _card;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _user = await AddUserAsync();
        _card = await AddStorageAsync(_user);
        await RunAsync(
            "INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor) VALUES ($1, $2, 'UAH', 700)",
            _user,
            _card
        );
    }

    [Fact]
    public async Task Keep_A_Start_Amount_With_No_Day_When_It_Was_There_Before()
    {
        await UpAsync();

        Assert.Equal(
            """[{"amount_minor":700,"as_of":null,"from_bank":false}]""",
            await RowsAsync("SELECT amount_minor, as_of, from_bank FROM storage_openings")
        );
    }

    [Theory]
    [InlineData(0, false)]
    [InlineData(500, true)]
    public async Task Refuse_Zero_Or_A_Bank_Amount_When_It_Has_No_Day(long amount, bool fromBank)
    {
        await UpAsync();

        await RefusesAsync(CheckViolation, () => AddAsync(amount, null, fromBank));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Take_Zero_When_It_Has_A_Day(bool fromBank)
    {
        await UpAsync();

        Assert.Equal(1, await AddAsync(0, "2026-03-10", fromBank));
    }

    [Fact]
    public async Task Drop_Only_The_Amounts_With_A_Day_When_It_Goes_Down()
    {
        await UpAsync();
        await AddAsync(500, "2026-03-10", fromBank: true);

        await DownAsync();
        Assert.Equal(
            """[{"currency":"UAH","amount_minor":700}]""",
            await RowsAsync("SELECT currency, amount_minor FROM storage_openings")
        );
        Assert.DoesNotContain("as_of", await ColumnsAsync("storage_openings"));
        await RefusesAsync(CheckViolation, () => RunAsync("UPDATE storage_openings SET amount_minor = 0"));
        await UpAsync();

        Assert.Equal("""[{"as_of":null}]""", await RowsAsync("SELECT as_of FROM storage_openings"));
    }

    private Task<int> AddAsync(long amount, string? asOf, bool fromBank) =>
        RunAsync(
            """
            INSERT INTO storage_openings (user_id, storage_id, currency, amount_minor, as_of, from_bank)
            VALUES ($1, $2, 'USD', $3, $4, $5)
            """,
            _user,
            _card,
            amount,
            asOf,
            fromBank
        );
}
