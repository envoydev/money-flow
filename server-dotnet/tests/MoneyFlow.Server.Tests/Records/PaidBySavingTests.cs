using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The saving that a spend was paid from.</summary>
public sealed class PaidBySavingTests(TestDatabase test) : RecordsTest(test)
{
    private static readonly string[] NoLabels = [];

    [Fact]
    public async Task Store_The_Saving_And_The_Own_Category_Of_A_Spend()
    {
        var saving = await SavingAsync(Alice.Id, "savings:ЗЗ-Відпустка");

        var answer = await CreateAsync(new { category = "ZZ-food", saving = "SAVINGS:зз-відпустка" });

        var created = BodyOf(answer, HttpStatusCode.Created);
        Assert.Equal(("ZZ-food", saving), (Text(created, "category"), Text(created, "saving")));
        Assert.Equal(JsonValueKind.Null, created.GetProperty("storageId").ValueKind);
        var read = await GetOneAsync(created.GetProperty("id").GetInt64());
        Assert.Equal(("ZZ-food", saving), (Text(read, "category"), Text(read, "saving")));
    }

    [Fact]
    public async Task Take_A_Spend_Whose_Category_Is_The_Saving_That_Paid_It()
    {
        var saving = await SavingAsync(Alice.Id, Saving);

        var created = BodyOf(await CreateAsync(new { category = saving, saving }), HttpStatusCode.Created);

        Assert.Equal((saving, saving), (Text(created, "category"), Text(created, "saving")));
    }

    [Theory]
    [InlineData("""{"direction":"income"}""")]
    [InlineData("""{"direction":"planned"}""")]
    [InlineData("""{"direction":"transfer","category":"savings:ZZ"}""")]
    [InlineData("""{"category":"savings:ZZ-other"}""")]
    public async Task Refuse_A_Saving_On_A_Record_That_It_Cannot_Pay(string record)
    {
        var saving = await SavingAsync(Alice.Id, Saving);
        var payload = Valid(JsonElement.Parse(record));
        payload["saving"] = saving;

        var answer = await AsAlice.SendAsync("POST", Records, payload);

        AssertRefused(answer, HttpStatusCode.BadRequest, "saving_needs_spend");
        Assert.Equal(0, (await PageAsync()).GetProperty("items").GetArrayLength());
    }

    [Fact]
    public async Task Refuse_An_Account_And_A_Saving_Together()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var saving = await SavingAsync(Alice.Id, Saving);

        var answer = await CreateAsync(new { storageId = bank, saving });

        AssertRefused(answer, HttpStatusCode.BadRequest, "saving_needs_spend");
    }

    [Fact]
    public async Task Refuse_An_Unknown_Name_A_List_And_The_Saving_Of_Another_User()
    {
        await SavingAsync(Alice.Id, "pot:ZZ");
        await SavingAsync(Bob.Id, "savings:ZZ-bob");

        foreach (var saving in (string[])["savings:ZZ-none", "pot:ZZ", "savings:ZZ-bob"])
        {
            AssertRefused(await CreateAsync(new { saving }), HttpStatusCode.BadRequest, "saving_unknown");
        }
    }

    [Fact]
    public async Task Swap_An_Account_For_A_Saving_And_Back_And_Clear_It_With_Null()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var saving = await SavingAsync(Alice.Id, Saving);
        var id = await IdOfAsync(new { storageId = bank });
        var fromSaving = Change(new { storageId = (long?)null, saving });

        var swapped = await PatchedAsync(id, fromSaving);
        Assert.Equal($$"""{"storageId":null,"saving":"{{saving}}"}""", Pick(swapped, "storageId", "saving"));
        var kept = await PatchedAsync(id, Change(new { amountMinor = 5 }));
        Assert.Equal(saving, Text(kept, "saving"));
        var back = await PatchedAsync(id, Change(new { storageId = bank, saving = (string?)null }));
        Assert.Equal($$"""{"storageId":{{bank}},"saving":null}""", Pick(back, "storageId", "saving"));
        await PatchedAsync(id, fromSaving);
        var cleared = await PatchedAsync(id, Change(new { saving = (string?)null }));
        Assert.Null(Text(cleared, "saving"));
    }

    [Fact]
    public async Task Judge_A_Change_By_What_The_Record_Becomes()
    {
        var bank = await StorageAsync(Alice.Id, "Bank");
        var saving = await SavingAsync(Alice.Id, Saving);
        var inBank = await IdOfAsync(new { storageId = bank });
        var fromSaving = await IdOfAsync(new { saving });

        (long Id, object Change)[] changes =
        [
            (inBank, Change(new { saving })),
            (fromSaving, Change(new { storageId = bank })),
            (fromSaving, new { category = "savings:ZZ-other", labels = NoLabels }),
        ];
        foreach (var (id, change) in changes)
        {
            AssertRefused(await PatchAsync(id, change), HttpStatusCode.BadRequest, "saving_needs_spend");
        }

        Assert.Equal(
            $$"""{"storageId":{{bank}},"saving":null}""",
            Pick(await GetOneAsync(inBank), "storageId", "saving")
        );
        Assert.Equal(
            $$"""{"category":null,"saving":"{{saving}}"}""",
            Pick(await GetOneAsync(fromSaving), "category", "saving")
        );
    }

    [Fact]
    public async Task Leave_The_Saving_Of_A_Sheet_Record_As_It_Is()
    {
        var saving = await SavingAsync(Alice.Id, Saving);
        var id = await ImportedAsync("daily");

        var answer = await PatchAsync(
            id,
            new
            {
                category = "daily",
                labels = NoLabels,
                saving,
            }
        );

        AssertRefused(answer, HttpStatusCode.Conflict, "sheet_record");
    }

    [Fact]
    public async Task List_The_Spends_Of_A_Saving_Beside_Its_Own_Records()
    {
        var saving = await SavingAsync(Alice.Id, Saving);
        var paid = await IdOfAsync(new { category = "ZZ-food", saving });
        var both = await IdOfAsync(new { category = saving, saving });
        var putIn = await IdOfAsync(new { direction = "transfer", category = saving });
        await IdOfAsync(new { category = "ZZ-food" });

        var found = await IdsOfAsync($"?category={Uri.EscapeDataString(saving)}");

        Assert.Equal([paid, both, putIn], found.Order());
    }

    private static string? Text(JsonElement body, string name) => body.GetProperty(name).GetString();

    /// <summary>A change with no category and no label, and the given fields.</summary>
    private static System.Text.Json.Nodes.JsonObject Change(object fields)
    {
        var change = JsonSerializer.SerializeToNode(fields)!.AsObject();
        change["category"] = null;
        change["labels"] = new System.Text.Json.Nodes.JsonArray();

        return change;
    }

    private async Task<JsonElement> PatchedAsync(long id, object change) =>
        BodyOf(await PatchAsync(id, change), HttpStatusCode.OK);
}
