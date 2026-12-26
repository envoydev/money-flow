using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The account of a record from a sheet, which the user can change.</summary>
public sealed class SheetAccountTests(TestDatabase test) : RecordsTest(test)
{
    private const string AsStored = """{"category":"daily","labels":[]}""";

    private static readonly string[] NoLabels = [];

    [Fact]
    public async Task Say_That_An_Account_Is_A_Guess()
    {
        var (id, card) = await GuessedAsync();

        Assert.Equal(
            $$"""{"storageId":{{card}},"storageGuessed":true}""",
            Pick(await GetOneAsync(id), "storageId", "storageGuessed")
        );
        await Test.Database.ExecuteAsync("UPDATE records SET storage_basis = 'bank' WHERE id = $1", id);
        Assert.Equal(
            $$"""{"storageId":{{card}},"storageGuessed":false}""",
            Pick(await GetOneAsync(id), "storageId", "storageGuessed")
        );
    }

    [Fact]
    public async Task Take_A_New_Account_And_Keep_The_Labels_Of_The_Sheet()
    {
        var (id, _) = await GuessedAsync();
        var cash = await StorageAsync(Alice.Id, "Cash");

        var answer = await AccountAsync(id, cash);

        Assert.Equal(
            $$"""{"storageId":{{cash}},"storageGuessed":false,"category":"daily","labels":[]}""",
            Pick(BodyOf(answer, HttpStatusCode.OK), "storageId", "storageGuessed", "category", "labels")
        );
        Assert.Equal((cash, "chosen", false), await StoredAsync(id));
        Assert.Null(await BalanceOfAsync(cash));
    }

    [Fact]
    public async Task Mark_The_Labels_As_Own_When_One_Changes_Beside_The_Account()
    {
        var (id, card) = await GuessedAsync();

        await PatchAsync(
            id,
            new
            {
                category = "daily",
                labels = new List<string> { "ZZ-new" },
                storageId = card,
            }
        );

        Assert.Equal((card, "chosen", true), await StoredAsync(id));
    }

    [Fact]
    public async Task Remember_That_The_User_Wants_No_Account()
    {
        var (id, _) = await GuessedAsync();

        var answer = await AccountAsync(id, null);

        Assert.Equal(
            """{"storageId":null,"storageGuessed":false}""",
            Pick(BodyOf(answer, HttpStatusCode.OK), "storageId", "storageGuessed")
        );
        Assert.Equal((null, "cleared", false), await StoredAsync(id));
    }

    [Fact]
    public async Task Refuse_What_Stands_Beside_The_Account_Of_A_Sheet_Record()
    {
        var (id, card) = await GuessedAsync();
        var saving = await SavingAsync(Alice.Id, Saving);
        var paid = await PaidBySavingAsync(saving);

        (long Id, object Change)[] changes =
        [
            (
                id,
                new
                {
                    category = "daily",
                    labels = NoLabels,
                    storageId = card,
                    note = "ZZ-new",
                }
            ),
            (
                id,
                new
                {
                    category = "daily",
                    labels = NoLabels,
                    storageId = (long?)null,
                    saving,
                }
            ),
            (
                paid,
                new
                {
                    category = "daily",
                    labels = NoLabels,
                    storageId = card,
                }
            ),
        ];
        foreach (var (record, change) in changes)
        {
            AssertRefused(await PatchAsync(record, change), HttpStatusCode.Conflict, "sheet_record");
        }

        var (storage, basis, _) = await StoredAsync(id);
        Assert.Equal((card, "guess"), (storage, basis));
    }

    [Fact]
    public async Task Refuse_The_Account_Of_Another_User()
    {
        var (id, _) = await GuessedAsync();
        var bobs = await StorageAsync(Bob.Id, "Bank");

        var answer = await AccountAsync(id, bobs);

        Assert.Equal("storage_unknown", answer.Reason);
    }

    [Fact]
    public async Task Move_The_Balance_For_A_Bill_That_Was_Paid_In_The_App()
    {
        var id = await ImportedAsync("mandatory");
        await Test.Database.ExecuteAsync("UPDATE records SET paid_on = '2026-11-20' WHERE id = $1", id);
        var cash = await StorageAsync(Alice.Id, "Cash");

        await PatchAsync(
            id,
            new
            {
                category = "mandatory",
                labels = NoLabels,
                storageId = cash,
            }
        );

        var (storage, basis, _) = await StoredAsync(id);
        Assert.Equal((cash, null), (storage, basis));
        Assert.Equal(-100, await BalanceOfAsync(cash));
    }

    [Fact]
    public async Task Forget_The_Account_Of_A_Bank_Record_That_A_Saving_Paid()
    {
        var card = await StorageAsync(Alice.Id, "Card");
        var saving = await SavingAsync(Alice.Id, Saving);
        var id = await IdOfAsync(new { storageId = card });
        await Test.Database.ExecuteAsync(
            "UPDATE records SET bank_ref = 'zz-1', storage_basis = 'bank' WHERE id = $1",
            id
        );

        var answer = await PatchAsync(
            id,
            new
            {
                category = (string?)null,
                labels = NoLabels,
                storageId = (long?)null,
                saving,
            }
        );

        Assert.Equal(saving, BodyOf(answer, HttpStatusCode.OK).GetProperty("saving").GetString());
        var (storage, basis, _) = await StoredAsync(id);
        Assert.Equal((null, null), (storage, basis));
    }

    /// <summary>A sheet record with an account that the import guessed.</summary>
    private async Task<(long Id, long Card)> GuessedAsync()
    {
        var card = await StorageAsync(Alice.Id, "Card");
        var id = await ImportedAsync("daily");
        await Test.Database.ExecuteAsync(
            "UPDATE records SET storage_id = $2, storage_basis = 'guess' WHERE id = $1",
            id,
            card
        );

        return (id, card);
    }

    private async Task<long> PaidBySavingAsync(string saving)
    {
        var id = await ImportedAsync("daily");
        await Test.Database.ExecuteAsync(
            "UPDATE records SET saving_id = (SELECT id FROM categories WHERE name = $2) WHERE id = $1",
            id,
            saving
        );

        return id;
    }

    /// <summary>Sends the record as it is stored, with another account.</summary>
    private Task<TestAnswer> AccountAsync(long id, long? storageId) =>
        PatchAsync(id, TestApp.Json($"{AsStored[..^1]},\"storageId\":{storageId?.ToString() ?? "null"}}}"));

    private async Task<(long? Storage, string? Basis, bool Classified)> StoredAsync(long id)
    {
        var rows = await Test.Database.QueryAsync(
            """
            SELECT storage_id, storage_basis, user_classified_at IS NOT NULL AS classified
              FROM records WHERE id = $1
            """,
            row => (row.NumberOrNull("storage_id"), row.TextOrNull("storage_basis"), row.Flag("classified")),
            id
        );

        return Assert.Single(rows);
    }
}
