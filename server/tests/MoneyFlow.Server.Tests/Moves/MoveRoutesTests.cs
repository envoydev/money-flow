using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Moves;

public sealed class MoveRoutesTests(TestDatabase test) : TwoUsersTest(test)
{
    private long _bank;
    private long _vault;

    public override async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        _bank = await AddAccountAsync(Alice, "Bank");
        _vault = await AddAccountAsync(Alice, "Vault");
    }

    [Fact]
    public async Task Write_Both_Legs_When_Money_Is_Exchanged()
    {
        var body = BodyOf(
            await SendAsync(
                new
                {
                    occurredOn = "2026-03-14",
                    from = Uah,
                    to = Usd,
                }
            ),
            HttpStatusCode.Created
        );

        var legs = body.GetProperty("records").EnumerateArray().ToList();
        Assert.Equal(2, legs.Count);
        Assert.Equal(Leg(legs[0], body, -1_000_000, "UAH", _bank), legs[0].GetRawText());
        Assert.Equal(Leg(legs[1], body, 24_000, "USD", _vault), legs[1].GetRawText());
        Assert.Equal((1, 2), await CountAsync());
    }

    [Fact]
    public async Task Give_Both_Legs_The_Sheet_Period_When_It_Holds_The_Day()
    {
        await new RecordSeed("2026-11-20", 100) { Imported = true }.AddAsync(Test.Database, Alice.Id);

        var body = BodyOf(
            await SendAsync(
                new
                {
                    occurredOn = "2026-12-07",
                    from = Uah,
                    to = Usd,
                }
            ),
            HttpStatusCode.Created
        );

        Assert.All(body.GetProperty("records").EnumerateArray(), leg =>
            Assert.Equal(
                ("2026-11-16", "2026-12-15"),
                (leg.GetProperty("periodStart").GetString(), leg.GetProperty("periodEnd").GetString())
            )
        );
    }

    [Fact]
    public async Task Accept_One_Account_When_The_Currencies_Differ()
    {
        var into = new
        {
            storageId = _bank,
            amountMinor = 24_000,
            currency = "USD",
        };

        var answer = await SendAsync(
            new
            {
                occurredOn = "2026-03-14",
                from = Uah,
                to = into,
            }
        );

        Assert.Equal(HttpStatusCode.Created, answer.Status);
    }

    [Fact]
    public async Task Refuse_A_Move_When_Both_Sides_Are_The_Same() =>
        await AssertNothingWrittenAsync(
            new
            {
                occurredOn = "2026-03-14",
                from = Uah,
                to = Uah,
            },
            "move_needs_difference"
        );

    [Fact]
    public async Task Call_An_Account_Unknown_When_It_Is_Of_Another_User()
    {
        var bobs = new
        {
            storageId = await AddAccountAsync(Bob, "Bank"),
            amountMinor = 24_000,
            currency = "USD",
        };

        await AssertNothingWrittenAsync(
            new
            {
                occurredOn = "2026-03-14",
                from = Uah,
                to = bobs,
            },
            "storage_unknown"
        );
    }

    [Fact]
    public async Task Write_Nothing_When_The_Second_Currency_Is_Unknown() =>
        await AssertNothingWrittenAsync(
            new
            {
                occurredOn = "2026-03-14",
                from = Uah,
                to = new
                {
                    storageId = _vault,
                    amountMinor = 24_000,
                    currency = "GBP",
                },
            },
            "currency_unknown"
        );

    [Theory]
    [InlineData("""{"occurredOn":"2026-03-14","from":{"storageId":1,"amountMinor":0,"currency":"UAH"},"to":TO}""")]
    [InlineData("""{"occurredOn":"2026-03-14","from":{"storageId":1,"amountMinor":-5,"currency":"UAH"},"to":TO}""")]
    [InlineData(
        """{"occurredOn":"2026-03-14","from":{"storageId":1,"amountMinor":1000000000000000,"currency":"UAH"},"to":TO}"""
    )]
    [InlineData("""{"occurredOn":"2026-03-14","from":TO,"to":{"storageId":2,"amountMinor":1,"currency":"uah"}}""")]
    [InlineData("""{"occurredOn":"14.03.2026","from":TO,"to":TO}""")]
    [InlineData("""{"occurredOn":"2026-03-14","from":TO,"to":TO,"label":"x"}""")]
    [InlineData("""{"occurredOn":"2026-03-14","from":TO}""")]
    [InlineData("""{"occurredOn":"2026-02-30","from":TO,"to":TO}""", "not_a_day")]
    public async Task Refuse_The_Body_When_A_Value_Is_Wrong(string body, string reason = "request_invalid")
    {
        const string Side = """{"storageId":1,"amountMinor":5,"currency":"UAH"}""";

        await AssertNothingWrittenAsync(TestApp.Json(body.Replace("TO", Side, StringComparison.Ordinal)), reason);
    }

    private object Uah =>
        new
        {
            storageId = _bank,
            amountMinor = 1_000_000,
            currency = "UAH",
        };

    private object Usd =>
        new
        {
            storageId = _vault,
            amountMinor = 24_000,
            currency = "USD",
        };

    private Task<TestAnswer> SendAsync(object body) => AsAlice.SendAsync("POST", "/api/moves", body);

    private Task<long> AddAccountAsync(TestUser owner, string name) =>
        InsertAsync("INSERT INTO storages (user_id, name, kind) VALUES ($1, $2, 'other') RETURNING id", owner.Id, name);

    private async Task AssertNothingWrittenAsync(object body, string reason)
    {
        AssertRefused(await SendAsync(body), HttpStatusCode.BadRequest, reason);
        Assert.Equal((0, 0), await CountAsync());
    }

    private async Task<(long Moves, long Records)> CountAsync() =>
        Assert.Single(
            await Test.Database.QueryAsync(
                "SELECT (SELECT count(*) FROM moves) AS moves, (SELECT count(*) FROM records) AS records",
                row => (row.Number("moves"), row.Number("records"))
            )
        );

    private static string Leg(
        System.Text.Json.JsonElement leg,
        System.Text.Json.JsonElement move,
        long amount,
        string currency,
        long storageId
    ) =>
        $$"""
        {"id":{{leg.GetProperty(
            "id"
        )}},"occurredOn":"2026-03-14","periodStart":"2026-02-16","periodEnd":"2026-03-15","amountMinor":{{amount}},"currency":"{{currency}}","direction":"transfer","note":null,"storageId":{{storageId}},"storageGuessed":false,"moveId":{{move.GetProperty(
            "id"
        )}},"saving":null,"unsettledCellId":null,"fromSheet":false,"category":null,"categoryKind":null,"labels":[],"counted":false,"cameBack":false,"createdAt":"{{leg.GetProperty(
                "createdAt"
            ).GetString()}}"}
        """;
}
