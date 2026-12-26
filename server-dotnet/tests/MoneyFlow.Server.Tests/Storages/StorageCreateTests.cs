using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Storages;

public sealed class StorageCreateTests(TestDatabase test) : StorageTest(test)
{
    private const string AddStorages = """
        INSERT INTO storages (user_id, name, kind)
        SELECT $1, 'ZZ-' || n, 'other' FROM generate_series($2::int, $3::int) AS n
        """;

    [Fact]
    public async Task Answer_The_New_Storage_When_It_Has_Openings()
    {
        var answer = await CreateAsync(
            new
            {
                name = "  Home vault ",
                kind = "vault",
                openings = new[]
                {
                    new { currency = "USD", amountMinor = 50_000 },
                    new { currency = "UAH", amountMinor = 120_000 },
                },
            }
        );

        var id = BodyOf(answer, HttpStatusCode.Created).GetProperty("id").GetInt64();
        Assert.Equal(
            $$"""
            {"id":{{id}},"name":"Home vault","kind":"vault","archived":false,"balances":[{"currency":"UAH","amountMinor":120000,"asOf":null,"fromBank":false},{"currency":"USD","amountMinor":50000,"asOf":null,"fromBank":false}]}
            """,
            answer.Text
        );
        Assert.Single(App.Log.Events("storage created"));
    }

    [Fact]
    public async Task List_No_Balances_When_There_Are_No_Openings()
    {
        var created = await CreateAsync(new { name = "Wallet", kind = "wallet" });

        var id = BodyOf(created, HttpStatusCode.Created).GetProperty("id").GetInt64();
        Assert.Equal(
            $$"""[{"id":{{id}},"name":"Wallet","kind":"wallet","archived":false,"balances":[]}]""",
            await ListAsync()
        );
    }

    [Fact]
    public async Task Answer_409_When_The_User_Has_The_Name_Already()
    {
        await AddStorageAsync("Bank");

        var second = await CreateAsync(new { name = "Bank", kind = "other" });

        AssertRefused(second, HttpStatusCode.Conflict, "storage_name_taken");
        Assert.Equal("conflict", second.Code);
        BodyOf(await CreateAsync(new { name = "Bank", kind = "other" }, AsBob), HttpStatusCode.Created);
    }

    [Fact]
    public async Task Write_Nothing_When_The_Currency_Is_Unknown()
    {
        var answer = await CreateAsync(
            new
            {
                name = "Bank",
                kind = "bank_account",
                openings = new[] { new { currency = "GBP", amountMinor = 100 } },
            }
        );

        AssertRefused(answer, HttpStatusCode.BadRequest, "currency_unknown");
        Assert.Equal("[]", await ListAsync());
    }

    [Theory]
    [InlineData("""{"name":"   ","kind":"wallet"}""", "name_blank")]
    [InlineData("""{"name":"Bank","kind":"piggy"}""", "request_invalid")]
    [InlineData("""{"name":"Bank"}""", "request_invalid")]
    [InlineData("""{"name":"Bank","kind":"wallet","userId":2}""", "request_invalid")]
    [InlineData(
        """{"name":"Bank","kind":"wallet","openings":[{"currency":"UAH","amountMinor":0}]}""",
        "request_invalid"
    )]
    [InlineData(
        """{"name":"Bank","kind":"wallet","openings":[{"currency":"UAH","amountMinor":1000000000000000}]}""",
        "request_invalid"
    )]
    [InlineData(
        """{"name":"Bank","kind":"wallet","openings":[{"currency":"uah","amountMinor":1}]}""",
        "request_invalid"
    )]
    [InlineData(
        """{"name":"Bank","kind":"wallet","openings":[{"currency":"UAH","amountMinor":1},{"currency":"UAH","amountMinor":2}]}""",
        "opening_duplicate"
    )]
    public async Task Answer_400_When_The_Body_Breaks_A_Rule(string body, string reason)
    {
        var answer = await CreateAsync(TestApp.Json(body));

        AssertRefused(answer, HttpStatusCode.BadRequest, reason);
        Assert.Equal("validation_failed", answer.Code);
    }

    [Fact]
    public async Task Answer_400_When_The_Name_Or_The_List_Is_Too_Long()
    {
        var openings = Enumerable.Repeat(new { currency = "UAH", amountMinor = 1 }, 11);

        var name = await CreateAsync(new { name = new string('x', 101), kind = "wallet" });
        var list = await CreateAsync(
            new
            {
                name = "Bank",
                kind = "wallet",
                openings,
            }
        );

        AssertRefused(name, HttpStatusCode.BadRequest, "name_too_long");
        AssertRefused(list, HttpStatusCode.BadRequest, "request_invalid");
    }

    [Fact]
    public async Task Answer_400_When_The_User_Has_A_Hundred_Storages()
    {
        await Test.Database.ExecuteAsync(AddStorages, Alice.Id, 1, 100);

        AssertRefused(
            await CreateAsync(new { name = "One too many", kind = "other" }),
            HttpStatusCode.BadRequest,
            "storages_full"
        );
    }

    [Fact]
    public async Task Count_A_Storage_When_Another_Request_Is_Still_Saving_It()
    {
        await Test.Database.ExecuteAsync(AddStorages, Alice.Id, 1, 99);

        var late = await Test.Database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", Alice.Id);
            await session.ExecuteAsync(AddStorages, Alice.Id, 100, 100);
            var waiting = CreateAsync(new { name = "ZZ-late", kind = "other" });
            await Test.WaitForLockAsync();

            return new { Answer = waiting };
        });

        AssertRefused(await late.Answer, HttpStatusCode.BadRequest, "storages_full");
    }
}
