using MoneyFlow.Server.Db;
using MoneyFlow.Server.Tests.TestSupport;
using Npgsql;

namespace MoneyFlow.Server.Tests.Db;

public sealed class DatabaseTests(EmptyTestDatabase test) : IClassFixture<EmptyTestDatabase>
{
    private const string EndThisConnection = "SELECT pg_terminate_backend(pg_backend_pid())";

    [Fact]
    public async Task Answer_The_Next_Query_When_A_Connection_Broke_In_Use()
    {
        await Assert.ThrowsAnyAsync<NpgsqlException>(() => test.Database.ExecuteAsync(EndThisConnection));

        Assert.Equal([1], await test.Database.QueryAsync("SELECT 1 AS one", row => row.Number("one")));
    }

    [Fact]
    public async Task Replace_And_Report_An_Idle_Connection_When_It_Broke()
    {
        var time = new Microsoft.Extensions.Time.Testing.FakeTimeProvider();
        var broken = new List<Exception>();
        await using var database = new Database(test.Config, time, broken.Add);
        var pids = await database.QueryAsync("SELECT pg_backend_pid() AS pid", row => row.Number("pid"));
        await test.Database.ExecuteAsync("SELECT pg_terminate_backend($1)", pids[0]);
        time.Advance(TimeSpan.FromMinutes(1));

        var answer = await database.QueryAsync("SELECT 1 AS one", row => row.Number("one"));

        Assert.Equal([1], answer);
        Assert.Single(broken);
    }

    [Fact]
    public async Task Read_A_Big_Number_And_A_Day_When_They_Fit_The_Api()
    {
        var rows = await test.Database.QueryAsync(
            "SELECT 9007199254740991::int8 AS big, '2026-02-28'::date AS day",
            row => (row.Number("big"), row.Day("day"))
        );

        Assert.Equal([(9_007_199_254_740_991, "2026-02-28")], rows);
    }

    [Theory]
    [InlineData("9007199254740992")]
    [InlineData("-9007199254740992")]
    public async Task Refuse_A_Number_When_It_Is_Past_The_Safe_Range(string number)
    {
        var error = await Assert.ThrowsAsync<OverflowException>(() =>
            test.Database.QueryAsync("SELECT $1::int8 AS big", row => row.Number("big"), number)
        );

        Assert.Equal("int8 value is past the safe integer range", error.Message);
    }

    [Fact]
    public async Task Keep_Null_When_A_Day_Is_Null() =>
        Assert.Equal([null], await test.Database.QueryAsync("SELECT NULL::date AS day", row => row.DayOrNull("day")));

    [Theory]
    [InlineData("0001-01-01")]
    [InlineData("1900-02-28")]
    [InlineData("2000-02-29")]
    [InlineData("2024-12-31")]
    [InlineData("9999-12-31")]
    [InlineData("10000-01-01")]
    [InlineData("275760-09-13")]
    public async Task Spell_A_Day_As_Postgres_When_It_Is_Read(string day) =>
        Assert.Equal([day], await test.Database.QueryAsync("SELECT $1::date AS day", row => row.Day("day"), day));

    [Fact]
    public async Task Spell_Every_Day_As_Postgres_When_Eight_Centuries_Are_Read()
    {
        var wrong = await test.Database.QueryAsync(
            "SELECT d::date AS day, to_char(d, 'YYYY-MM-DD') AS text FROM generate_series('1600-01-01'::date, '2400-12-31'::date, '1 day') AS d",
            row => row.Day("day") == row.Text("text")
        );

        Assert.Equal(292_560, wrong.Count);
        Assert.DoesNotContain(false, wrong);
    }

    [Theory]
    [InlineData("2026-01-02 03:04:05.120999+00", "2026-01-02T03:04:05.120Z")]
    [InlineData("2026-01-02 03:04:05+02", "2026-01-02T01:04:05.000Z")]
    [InlineData("2026-01-02 03:04:05.9999995+00", "2026-01-02T03:04:06.000Z")]
    public async Task Cut_A_Time_To_Three_Digits_When_It_Is_Read(string stored, string expected) =>
        Assert.Equal(
            [expected],
            await test.Database.QueryAsync("SELECT $1::timestamptz AS at", row => row.Time("at"), stored)
        );

    [Fact]
    public async Task Send_Every_Kind_Of_Value_When_It_Is_A_Parameter()
    {
        string[] texts = ["a,b", "c\"d", "e\\f", "", "NULL", "{їжак}"];

        var rows = await test.Database.QueryAsync(
            "SELECT $1::text[] AS texts, $2::bigint[] AS numbers, $3::boolean AS flag, $4::bytea AS bytes, $5::text AS none, $6::bigint + 1 AS sum",
            row => new
            {
                Texts = row.Texts("texts"),
                Flag = row.Flag("flag"),
                Bytes = row.Bytes("bytes"),
                None = row.TextOrNull("none"),
                Sum = row.Number("sum"),
            },
            texts,
            new long[] { 1, -2 },
            true,
            new byte[] { 0, 255 },
            null,
            41L
        );

        var sent = Assert.Single(rows);
        Assert.Equal(texts, sent.Texts);
        Assert.True(sent.Flag);
        Assert.Equal([0, 255], sent.Bytes);
        Assert.Null(sent.None);
        Assert.Equal(42, sent.Sum);
    }

    [Fact]
    public async Task Store_A_Replacement_Character_When_A_Text_Holds_Half_A_Pair() =>
        Assert.Equal(
            ["a\uFFFDb😀"],
            await test.Database.QueryAsync("SELECT $1::text AS text", row => row.Text("text"), "a\uD83Db😀")
        );
}
