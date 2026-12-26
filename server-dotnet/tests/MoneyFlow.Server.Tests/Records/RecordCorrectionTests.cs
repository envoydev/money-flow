using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>A change of the amount, the day, the note or the account of a saved record.</summary>
public sealed class RecordCorrectionTests(TestDatabase test) : RecordsTest(test)
{
    private static readonly string[] NoLabels = [];

    [Fact]
    public async Task Change_Amount_Day_Note_And_Account_And_Move_The_Balances()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var cash = await StorageAsync(Alice.Id, "Cash");
        var id = await IdOfAsync(
            new
            {
                storageId = bank,
                amountMinor = 500,
                note = "old",
            }
        );

        var answer = await PatchAsync(
            id,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                amountMinor = 700,
                occurredOn = "2026-04-20",
                note = " new ",
                storageId = cash,
            }
        );

        AssertChanged(BodyOf(answer, HttpStatusCode.OK), cash);
        Assert.Null(await BalanceOfAsync(bank));
        Assert.Equal(-700, await BalanceOfAsync(cash));
    }

    [Fact]
    public async Task Clear_With_Null_And_Keep_What_Is_Not_Named()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var id = await IdOfAsync(new { storageId = bank, note = "old" });

        var kept = await PatchAsync(
            id,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                amountMinor = 1,
            }
        );

        Assert.Equal(
            $$"""{"note":"old","storageId":{{bank}},"occurredOn":"2026-03-14"}""",
            Pick(BodyOf(kept, HttpStatusCode.OK), "note", "storageId", "occurredOn")
        );
        var cleared = await PatchAsync(
            id,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                note = (string?)null,
                storageId = (long?)null,
            }
        );
        Assert.Equal(
            """{"note":null,"storageId":null,"amountMinor":1}""",
            Pick(BodyOf(cleared, HttpStatusCode.OK), "note", "storageId", "amountMinor")
        );
    }

    [Fact]
    public async Task Leave_A_Sheet_Record_As_It_Is()
    {
        var id = await ImportedAsync("daily");
        var items = (await PageAsync()).GetProperty("items");
        Assert.Equal(
            $$"""{"id":{{id}},"fromSheet":true}""",
            Pick(Assert.Single(items.EnumerateArray()), "id", "fromSheet")
        );

        var answer = await PatchAsync(
            id,
            new
            {
                category = "daily",
                labels = NoLabels,
                amountMinor = 5,
            }
        );

        AssertRefused(answer, HttpStatusCode.Conflict, "sheet_record");
        Assert.Equal(
            """{"amountMinor":100,"category":"daily"}""",
            Pick(await GetOneAsync(id), "amountMinor", "category")
        );
        var same = await PatchAsync(id, new { category = "daily", labels = NoLabels });
        Assert.Equal(HttpStatusCode.OK, same.Status);
    }

    [Fact]
    public async Task Leave_One_Side_Of_A_Move_As_It_Is()
    {
        var (leg, _) = await MoveLegsAsync();

        var answer = await PatchAsync(
            leg,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                occurredOn = "2026-03-02",
            }
        );

        AssertRefused(answer, HttpStatusCode.Conflict, "move_leg");
        Assert.Equal("2026-03-01", (await GetOneAsync(leg)).GetProperty("occurredOn").GetString());
    }

    [Fact]
    public async Task Answer_404_For_A_Record_Of_Another_User_And_Refuse_Their_Account()
    {
        var bobs = await InsertRowAsync(Bob.Id, new Row());
        var bobsBank = await StorageAsync(Bob.Id, "Bank");
        var own = await IdOfAsync();

        var other = await PatchAsync(
            bobs,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                amountMinor = 5,
            }
        );
        var account = await PatchAsync(
            own,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                storageId = bobsBank,
            }
        );

        Assert.Equal(HttpStatusCode.NotFound, other.Status);
        Assert.Equal("storage_unknown", account.Reason);
    }

    [Fact]
    public async Task Refuse_An_Account_On_A_Planned_Record()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var id = await IdOfAsync(new { direction = "planned" });

        var answer = await PatchAsync(
            id,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                storageId = bank,
            }
        );

        Assert.Equal("storage_needs_direction", answer.Reason);
    }

    [Theory]
    [InlineData("""{"category":null,"labels":[],"amountMinor":0}""")]
    [InlineData("""{"category":null,"labels":[],"occurredOn":"2026-02-30"}""")]
    [InlineData("""{"category":null,"labels":[],"direction":"income"}""")]
    public async Task Refuse_A_Change_That_Is_Wrong(string body)
    {
        var id = await IdOfAsync();

        var answer = await PatchAsync(id, TestApp.Json(body));

        Assert.Equal(HttpStatusCode.BadRequest, answer.Status);
    }

    private static void AssertChanged(JsonElement record, long cash) =>
        Assert.Equal(
            $$"""
            {"amountMinor":700,"occurredOn":"2026-04-20","periodStart":"2026-04-16","periodEnd":"2026-05-15","note":"new","storageId":{{cash}},"direction":"spend"}
            """,
            Pick(record, "amountMinor", "occurredOn", "periodStart", "periodEnd", "note", "storageId", "direction")
        );
}
