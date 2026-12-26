using System.Text.Json;
using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class BankAddCommandTests(TestDatabase test) : FileCommandTest(test)
{
    private const string OneAdded = "added 1, already there 0, may be typed in the app 0";

    private const string BadLabels = "labels are not 1 to 10 names that a label can have";

    private static readonly Payment First = new("zz-1");

    public static TheoryData<string, string> BadFields =>
        new()
        {
            { "\"day\":\"2025-02-30\"", "day is not a real day" },
            { "\"amountMinor\":1.5", "amountMinor is not a whole number above 0" },
            { "\"amountMinor\":0", "amountMinor is not a whole number above 0" },
            { "\"currency\":\"GBP\"", "currency is not one of UAH, USD, EUR" },
            { "\"direction\":\"transfer\"", "direction is not one of spend, income" },
            { $"\"note\":\"{new string('Z', 201)}\"", "note is not a text of at most 200 characters" },
            { $"\"labels\":[\"{new string('Z', 61)}\"]", BadLabels },
            { "\"labels\":[\"not_counted\"]", BadLabels },
            { "\"labels\":[]", BadLabels },
            { "\"labels\":[\"a\",\"b\",\"c\",\"d\",\"e\",\"f\",\"g\",\"h\",\"i\",\"j\",\"k\"]", BadLabels },
            { "\"bankRef\":\"zz-1\"", "an earlier row has the same bankRef" },
            { "\"bankRef\":\"\"", "bankRef is not a bank id" },
        };

    [Fact]
    public async Task Add_Each_Payment_In_Its_Period_When_It_Is_New()
    {
        var second = new Payment("zz-2")
        {
            Day = "2025-04-02",
            Note = null,
            Labels = ["zz-food"],
        };

        var run = await LoadAsync(new[] { First, second });

        Assert.Equal((0, "added 2, already there 0, may be typed in the app 0"), (run.Code, run.Text));
        Assert.Equal(
            [
                $"{Alice.Id}|zz-1|2025-03-10|2025-02-16|4321|UAH|spend|ZZ-shop|true|daily|ZZ-Food,ZZ-Kin",
                $"{Alice.Id}|zz-2|2025-04-02|2025-03-16|4321|UAH|spend||true|daily|ZZ-Food",
            ],
            await StoredAsync()
        );
    }

    [Fact]
    public async Task Add_Nothing_When_The_File_Is_Loaded_Again()
    {
        Payment[] rows = [First, new("zz-2")];
        await LoadAsync(rows);

        var run = await LoadAsync(rows);

        Assert.Equal((0, "added 0, already there 2, may be typed in the app 0"), (run.Code, run.Text));
        Assert.Equal(2, (await StoredAsync()).Count);
    }

    [Fact]
    public async Task Save_Nothing_When_It_Is_A_Dry_Run()
    {
        var run = await LoadAsync(new[] { First }, "--dry-run");

        Assert.Equal((0, $"{OneAdded}\ndry run - nothing saved"), (run.Code, run.Text));
        Assert.Empty(await StoredAsync());
    }

    [Fact]
    public async Task Add_A_Payment_Once_When_Two_Runs_Meet()
    {
        var runs = await Task.WhenAll(LoadAsync(new[] { First }), LoadAsync(new[] { First }));

        Assert.Contains(runs, run => run.Code == 0);
        Assert.Single(await StoredAsync());
    }

    [Fact]
    public async Task Give_No_Category_When_The_Payment_Is_An_Income()
    {
        await LoadAsync(new[] { First with { Direction = "income", Labels = ["Income"] } });

        Assert.EndsWith("|income|ZZ-shop|true||Income", Assert.Single(await StoredAsync()), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Keep_A_Bank_Id_Apart_When_Two_Users_Have_It()
    {
        await TestUsers.AddAsync(Test.Database, "bob");
        await LoadAsync(new[] { First });

        Assert.Equal(0, (await LoadForAsync("bob", new[] { First })).Code);
        Assert.Equal(2, (await StoredAsync()).Count);
    }

    [Theory]
    [InlineData(10_040)]
    [InlineData(10_000)]
    public async Task Name_The_Record_When_The_Payment_May_Be_Typed_Already(long amount)
    {
        var typed = await TypeInAppAsync(10_100, "2025-03-08", "UAH");
        var bank = new[] { First with { AmountMinor = amount } };

        foreach (var run in new[] { await LoadAsync(bank, "--dry-run"), await LoadAsync(bank) })
        {
            Assert.Equal((0, "added 0, already there 0, may be typed in the app 1"), (run.Code, run.Out[0]));
            Assert.Equal(
                [$"row 1 may be record {typed}, look at it in the app; --keep-both adds the row too"],
                run.Err
            );
        }

        Assert.Single(await StoredAsync());
        Assert.Equal([OneAdded], (await LoadAsync(bank, "--keep-both")).Out);
        Assert.Equal(2, (await StoredAsync()).Count);
    }

    [Theory]
    [InlineData(4321, "2025-03-06", "UAH")]
    [InlineData(4422, "2025-03-10", "UAH")]
    [InlineData(4321, "2025-03-10", "USD")]
    public async Task Add_The_Payment_When_The_Typed_Record_Is_Another(long amount, string day, string currency)
    {
        await TypeInAppAsync(amount, day, currency);

        Assert.Equal([OneAdded], (await LoadAsync(new[] { First })).Out);
    }

    [Fact]
    public async Task Add_The_Payment_When_The_Near_One_Came_From_The_Bank()
    {
        await LoadAsync(new[] { First });

        Assert.Equal([OneAdded], (await LoadAsync(new[] { new Payment("zz-2") })).Out);
    }

    [Theory]
    [MemberData(nameof(BadFields))]
    public async Task Write_Nothing_When_One_Row_Is_Wrong(string field, string reason)
    {
        var good = JsonSerializer.Serialize(new[] { First, new("zz-2") }, JsonSerializerOptions.Web);
        var bad = JsonSerializer.Serialize(new Payment("zz-3"), JsonSerializerOptions.Web)[..^1];

        // Of two fields with one name the last one counts.
        var run = await LoadAsync($"{good[..^1]},{bad},{field}}}]");

        Assert.Equal((1, $"bad file - row 3: {reason} - nothing added"), (run.Code, run.Text));
        Assert.Empty(await StoredAsync());
    }

    [Theory]
    [InlineData("ZZ-secret {", "it is not JSON")]
    [InlineData("""{"rows":[]}""", "it holds no list of rows")]
    [InlineData("[[]]", "row 1: bankRef is not a bank id")]
    public async Task Write_Nothing_When_The_File_Holds_No_Rows(string content, string reason)
    {
        var run = await LoadAsync(content);

        Assert.Equal((1, $"bad file - {reason} - nothing added"), (run.Code, run.Text));
    }

    [Fact]
    public async Task Refuse_When_The_User_Or_The_File_Is_Missing()
    {
        var unknown = await LoadForAsync("carol", new[] { First });
        var noName = await RunAsync("alice");
        var noFile = await RunAsync("alice", "/tmp/zz-none.json");

        Assert.Equal((1, "no user carol - nothing added"), (unknown.Code, unknown.Text));
        Assert.Equal(
            (1, "usage: money-flow bank:add <username> <to-add.json> [--dry-run] [--keep-both]"),
            (noName.Code, noName.Text)
        );
        Assert.Equal((1, "adding failed: Error ENOENT - nothing added"), (noFile.Code, noFile.Text));
    }

    private protected override Task<int> CommandAsync(string[] args, CommandTools tools) =>
        BankAddCommand.RunAsync(args, tools);

    private Task<IReadOnlyList<string>> StoredAsync() =>
        Test.Database.QueryAsync(
            """
            SELECT concat_ws('|', r.user_id, coalesce(r.bank_ref, ''), r.occurred_on, r.period_start, r.amount_minor,
                             r.currency, r.direction, coalesce(r.label, ''), r.counted::TEXT, coalesce(c.name, ''),
                             (SELECT string_agg(t.name, ',' ORDER BY t.name)
                                FROM record_tags AS rt JOIN tags AS t ON t.id = rt.tag_id
                               WHERE rt.record_id = r.id)) AS line
              FROM records AS r LEFT JOIN categories AS c ON c.id = r.category_id
             ORDER BY r.id
            """,
            row => row.Text("line")
        );

    private async Task<long> TypeInAppAsync(long amount, string day, string currency) =>
        await new RecordSeed(day, amount)
        {
            Start = "2025-03-01",
            End = "2025-03-31",
            Currency = currency,
        }.AddAsync(Test.Database, Alice.Id);

    private sealed record Payment(string BankRef)
    {
        public string Day { get; init; } = "2025-03-10";

        public long AmountMinor { get; init; } = 4321;

        public string Currency { get; init; } = "UAH";

        public string Direction { get; init; } = "spend";

        public string? Note { get; init; } = "ZZ-shop";

        public IReadOnlyList<string> Labels { get; init; } = ["ZZ-Food", "ZZ-Kin"];
    }
}
