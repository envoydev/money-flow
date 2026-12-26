using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The log lines of the record routes: ids only.</summary>
public sealed class RecordLogTests(TestDatabase test) : RecordRoutesTest(test)
{
    [Fact]
    public async Task Log_A_New_Record_With_Its_Storage_And_Cell()
    {
        var bank = await StorageAsync(Alice.Id, "ZZ-bank");
        var cell = await InsertAsync(
            """
            INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question)
            VALUES ($1, 'ZZ-2026/ZZ-sheet.xlsx', 'ZZ-sheet', 'C1', 'ZZ-seen', 'ZZ-question') RETURNING id
            """,
            Alice.Id
        );

        var id = await IdOfAsync($$"""{"storageId":{{bank}},"unsettledCellId":{{cell}},"note":"ZZ-secret"}""");

        var created = await LineAsync("record created");
        var recorded = await LineAsync("cell recorded");
        Assert.Equal(
            (Alice.Id, id, bank),
            (Field(created, "userId"), Field(created, "recordId"), Field(created, "storageId"))
        );
        Assert.Equal(
            (Alice.Id, id, cell),
            (Field(recorded, "userId"), Field(recorded, "recordId"), Field(recorded, "unsettledCellId"))
        );
        Assert.DoesNotContain("ZZ-secret", App.Log.Text, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("{}", "record classified")]
    [InlineData("""{"note":"ZZ-new"}""", "record corrected")]
    public async Task Log_A_Change_By_What_It_Names(string changes, string message)
    {
        var id = await IdOfAsync();

        Assert.Equal(HttpStatusCode.OK, (await ChangeAsync(id, changes)).Status);

        var line = await LineAsync(message);
        Assert.Equal((Alice.Id, id), (Field(line, "userId"), Field(line, "recordId")));
    }

    [Fact]
    public async Task Log_A_Delete_With_The_Move_That_Went_With_It()
    {
        var (first, _) = await MoveLegsAsync();
        var moveId = (await GetOneAsync(first)).GetProperty("moveId").GetInt64();

        await DeleteAsync(first);

        var line = await LineAsync("record deleted");
        Assert.Equal(
            (Alice.Id, first, moveId),
            (Field(line, "userId"), Field(line, "recordId"), Field(line, "moveId"))
        );
    }

    private static long Field(JsonElement line, string name) => line.GetProperty(name).GetInt64();

    private async Task<JsonElement> LineAsync(string message)
    {
        await App.Log.WaitForAsync(message);

        return Assert.Single(App.Log.Events(message));
    }
}
