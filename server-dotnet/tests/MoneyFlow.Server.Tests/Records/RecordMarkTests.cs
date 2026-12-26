using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The marks for money that came back and for a record that counts.</summary>
public sealed class RecordMarkTests(TestDatabase test) : RecordRoutesTest(test)
{
    [Fact]
    public async Task Take_A_New_Record_Out_Of_The_Totals_When_Its_Money_Came_Back()
    {
        var id = await IdOfAsync("""{"cameBack":true,"counted":true}""");

        Assert.Equal((false, true), Flags(await GetOneAsync(id)));
    }

    [Fact]
    public async Task Keep_The_Came_Back_Mark_When_A_Change_Names_None()
    {
        var id = await IdOfAsync();

        Assert.Equal((false, true), await ChangedFlagsAsync(id, """{"cameBack":true}"""));
        Assert.Equal((false, true), await ChangedFlagsAsync(id));
    }

    [Fact]
    public async Task Count_Again_When_The_Came_Back_Mark_Goes_Or_The_Record_Counts()
    {
        var id = await IdOfAsync("""{"cameBack":true}""");

        Assert.Equal((true, false), await ChangedFlagsAsync(id, """{"counted":true,"cameBack":false}"""));
        await ChangeAsync(id, """{"cameBack":true}""");
        Assert.Equal((true, false), await ChangedFlagsAsync(id, """{"counted":true}"""));
    }

    [Fact]
    public async Task Mark_A_Record_Of_A_Sheet_As_Came_Back()
    {
        var id = await ImportedAsync(Alice.Id);

        Assert.Equal((false, true), await ChangedFlagsAsync(id, """{"cameBack":true}"""));
    }

    [Fact]
    public async Task Refuse_The_Came_Back_Mark_When_The_Record_Is_A_Side_Of_A_Move()
    {
        var (first, _) = await MoveLegsAsync();

        var answer = await ChangeAsync(first, """{"cameBack":true}""");

        AssertRefused(answer, HttpStatusCode.Conflict, "move_leg");
        Assert.Equal(HttpStatusCode.OK, (await ChangeAsync(first, """{"cameBack":false}""")).Status);
    }

    [Theory]
    [InlineData("cameBack", "came_back", false)]
    [InlineData("counted", "counted", true)]
    public async Task Leave_The_Mark_When_The_Record_Is_Of_Another_User(string name, string column, bool stored)
    {
        var id = await ImportedAsync(Bob.Id);

        var answer = await ChangeAsync(id, $$"""{"{{name}}":{{(stored ? "false" : "true")}}}""");

        Assert.Equal(HttpStatusCode.NotFound, answer.Status);
        var values = await ColumnAsync(
            $"SELECT {column} AS mark FROM records WHERE id = $1",
            row => row.Flag("mark"),
            id
        );
        Assert.Equal([stored], values);
    }

    [Theory]
    [InlineData("cameBack", "\"no\"")]
    [InlineData("cameBack", "0")]
    [InlineData("cameBack", "null")]
    [InlineData("counted", "\"no\"")]
    [InlineData("counted", "0")]
    [InlineData("counted", "null")]
    public async Task Refuse_The_Mark_When_It_Is_No_Flag(string name, string value)
    {
        var id = await IdOfAsync();
        var changes = $$"""{"{{name}}":{{value}}}""";

        Assert.Equal(HttpStatusCode.BadRequest, (await ChangeAsync(id, changes)).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await CreateAsync(changes)).Status);
    }

    [Fact]
    public async Task Filter_The_List_By_The_Came_Back_Mark()
    {
        var marked = await IdOfAsync("""{"cameBack":true}""");
        var plain = await IdOfAsync("""{"counted":false}""");

        Assert.Equal([marked], await IdsOfAsync("?cameBack=yes"));
        Assert.Equal([plain], await IdsOfAsync("?cameBack=no"));
    }

    [Fact]
    public async Task Store_A_Record_That_Does_Not_Count()
    {
        var id = await IdOfAsync("""{"counted":false}""");

        Assert.False((await GetOneAsync(id)).GetProperty("counted").GetBoolean());
    }

    [Fact]
    public async Task Keep_The_Counted_Mark_When_A_Change_Names_None()
    {
        var id = await IdOfAsync();

        Assert.Equal((false, false), await ChangedFlagsAsync(id, """{"counted":false}"""));
        Assert.Equal((false, false), await ChangedFlagsAsync(id));
        Assert.Equal((true, false), await ChangedFlagsAsync(id, """{"counted":true}"""));
    }

    [Fact]
    public async Task Set_Both_Legs_And_Categorize_Only_The_Named_One()
    {
        var (first, second) = await MoveLegsAsync();

        await ChangeAsync(first, """{"category":"ZZ-mine","counted":false}""");

        var (named, other) = (await GetOneAsync(first), await GetOneAsync(second));
        Assert.Equal((false, "ZZ-mine"), (Flags(named).Item1, named.GetProperty("category").GetString()));
        Assert.Equal((false, null), (Flags(other).Item1, other.GetProperty("category").GetString()));
    }

    [Fact]
    public async Task Answer_Changes_Sent_At_Once_On_Opposite_Legs()
    {
        var (first, second) = await MoveLegsAsync();

        var answers = await Task.WhenAll(
            Enumerable
                .Range(0, 8)
                .Select(i =>
                    ChangeAsync(i % 2 == 1 ? first : second, i > 3 ? """{"counted":true}""" : """{"counted":false}""")
                )
        );

        Assert.All(answers, answer => Assert.Equal(HttpStatusCode.OK, answer.Status));
        Assert.Single(
            await ColumnAsync(
                "SELECT DISTINCT counted FROM records WHERE id = ANY($1)",
                row => row.Flag("counted"),
                new long[] { first, second }
            )
        );
    }

    private async Task<(bool, bool)> ChangedFlagsAsync(long id, string marks = "{}") =>
        Flags(BodyOf(await ChangeAsync(id, marks), HttpStatusCode.OK));
}
