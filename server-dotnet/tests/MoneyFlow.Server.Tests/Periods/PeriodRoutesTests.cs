using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Periods;

public sealed class PeriodRoutesTests(TestDatabase test) : PeriodTest(test)
{
    private const string Categories = "/api/periods/2026-11-16/categories";
    private const string Balances = "/api/periods/2026-11-16/balances";

    [Fact]
    public async Task List_One_Period_For_Each_Start_When_The_Ends_Differ()
    {
        await AddAsync(new RecordSeed(Day, 5000, "income"));
        await AddAsync(new RecordSeed(null, 40, "planned"));
        await AddAsync(new RecordSeed("2026-09-20", 10) { Start = "2026-09-16", End = "2026-10-15" });
        await AddAsync(new RecordSeed("2026-09-20", 10) { Start = "2026-09-16", End = "2026-10-20" });
        await AddAsync(new RecordSeed(Day, 999), Bob);
        await Test.Database.ExecuteAsync(
            """
            INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
            VALUES ($1, '2026-10-16', '2026-11-15', 'on_hand', 'ZZ-cash', 1500, 'UAH')
            """,
            Alice.Id
        );

        Assert.Equal(
            """
            {"periods":[{"start":"2026-11-16","end":"2026-12-15","records":2},{"start":"2026-10-16","end":"2026-11-15","records":0},{"start":"2026-09-16","end":"2026-10-20","records":2}],"current":{"start":"2026-11-16","end":"2026-12-15"}}
            """,
            await ReadAsync("/api/periods?today=2026-12-07")
        );
    }

    [Theory]
    [InlineData("/api/periods", "request_invalid")]
    [InlineData("/api/periods?today=2026-02-30", "not_a_day")]
    [InlineData("/api/periods?today=december", "request_invalid")]
    [InlineData("/api/periods?today=2026-12-07&x=1", "request_invalid")]
    [InlineData("/api/periods/nope/categories", "request_invalid")]
    [InlineData("/api/periods/2026-02-30/balances", "not_a_day")]
    public async Task Refuse_A_Day_When_It_Is_Wrong(string path, string reason) =>
        AssertRefused(await AsAlice.SendAsync("GET", path), HttpStatusCode.BadRequest, reason);

    [Fact]
    public async Task Add_Up_Each_Category_In_The_Sheet_Order_When_The_Period_Has_Records()
    {
        await AddAsync(new RecordSeed(null, 40, "planned"));
        await AddAsync(new RecordSeed(Day, 70, Category: "ZZ-custom"));
        await AddAsync(new RecordSeed(Day, 50, "transfer", "savings:ZZ-USD") { Currency = "USD" });
        await AddAsync(new RecordSeed(Day, 100, "transfer", "pot:ZZ-a"));
        await AddAsync(new RecordSeed(Day, 90, "transfer", "pot"));
        await AddAsync(new RecordSeed(Day, 300, Category: "daily") { Labels = ["daily", "ZZ-food"] });
        await AddAsync(new RecordSeed(Day, 200, Category: "daily"));
        await AddAsync(new RecordSeed(Day, 3, Category: "daily") { Currency = "USD" });
        await AddAsync(new RecordSeed(Day, 5000, "income", "income"));
        await AddAsync(new RecordSeed(Day, 999, Category: "ZZ-bob"), Bob);

        Assert.Equal(
            """
            [{"name":"income","kind":"sheet","records":1,"totals":[{"currency":"UAH","income":5000,"spend":0,"transfer":0,"carryOver":0,"planned":0}]},{"name":"daily","kind":"sheet","records":3,"totals":[{"currency":"UAH","income":0,"spend":500,"transfer":0,"carryOver":0,"planned":0},{"currency":"USD","income":0,"spend":3,"transfer":0,"carryOver":0,"planned":0}]},{"name":"pot","kind":"pot","records":1,"totals":[{"currency":"UAH","income":0,"spend":0,"transfer":90,"carryOver":0,"planned":0}]},{"name":"pot:ZZ-a","kind":"pot","records":1,"totals":[{"currency":"UAH","income":0,"spend":0,"transfer":100,"carryOver":0,"planned":0}]},{"name":"savings:ZZ-USD","kind":"savings","records":1,"totals":[{"currency":"USD","income":0,"spend":0,"transfer":50,"carryOver":0,"planned":0}]},{"name":"ZZ-custom","kind":"custom","records":1,"totals":[{"currency":"UAH","income":0,"spend":70,"transfer":0,"carryOver":0,"planned":0}]},{"name":null,"kind":"none","records":1,"totals":[{"currency":"UAH","income":0,"spend":0,"transfer":0,"carryOver":0,"planned":40}]}]
            """,
            await ReadAsync(Categories)
        );
    }

    [Theory]
    [InlineData("income", "income")]
    [InlineData("spend", "spend")]
    [InlineData("transfer", "transfer")]
    [InlineData("carry_over", "carryOver")]
    [InlineData("planned", "planned")]
    public async Task Add_Only_Counted_Records_When_Some_Are_Left_Out(string direction, string field)
    {
        await AddAsync(new RecordSeed(Day, 100, direction, "ZZ-mix"));
        await AddAsync(new RecordSeed(Day, 7, direction, "ZZ-mix") { Counted = false });

        var text = await ReadAsync(Categories);

        Assert.Contains("\"records\":2", text, StringComparison.Ordinal);
        Assert.Contains($"\"{field}\":100", text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task List_A_Category_With_Zeros_When_No_Record_Counts()
    {
        await AddAsync(new RecordSeed(Day, 7, Category: "ZZ-mix") { Counted = false });

        Assert.Equal(
            """[{"name":"ZZ-mix","kind":"custom","records":1,"totals":[{"currency":"UAH","income":0,"spend":0,"transfer":0,"carryOver":0,"planned":0}]}]""",
            await ReadAsync(Categories)
        );
        Assert.Equal("[]", await ReadAsync("/api/periods/2020-01-16/categories"));
    }

    [Fact]
    public async Task List_The_Balances_By_Kind_And_Stored_Name_When_One_Has_A_Ukrainian_Text()
    {
        await AddBalanceAsync("pot", "ZZ-b", 1000);
        await AddBalanceAsync("pot", "ZZ-a", 900);
        await AddBalanceAsync("on_hand", "ZZ-cash", 2000);
        await AddBalanceAsync("on_hand", "ZZ-bob", 999, Bob);
        await Test.Database.ExecuteAsync(
            "INSERT INTO text_translations (user_id, original, uk) VALUES ($1, 'ZZ-a', 'ЯЯ'), ($2, 'ZZ-b', 'АА')",
            Alice.Id,
            Bob.Id
        );

        Assert.Equal(
            """
            [{"kind":"on_hand","name":"ZZ-cash","amountMinor":2000,"currency":"UAH"},{"kind":"pot","name":"ЯЯ","amountMinor":900,"currency":"UAH"},{"kind":"pot","name":"ZZ-b","amountMinor":1000,"currency":"UAH"}]
            """,
            await ReadAsync(Balances)
        );
    }
}
