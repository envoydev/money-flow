using System.Net;
using System.Text.Json;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Records;

/// <summary>The Ukrainian text of a note.</summary>
public sealed class RecordNoteTextTests(TestDatabase test) : RecordRoutesTest(test)
{
    private const string Stored = "ЗЗ-хлеб";
    private const string Shown = "ЗЗ-хліб";

    [Fact]
    public async Task Show_The_Ukrainian_Text_And_Keep_The_Stored_Note()
    {
        await TranslateAsync();
        var id = await IdOfAsync($$"""{"note":"{{Stored}}"}""");

        Assert.Equal([Shown], await NotesAsync());
        Assert.Equal(Shown, (await GetOneAsync(id)).GetProperty("note").GetString());
        var patched = BodyOf(await ChangeAsync(id, """{"labels":["ZZ-food"]}"""), HttpStatusCode.OK);
        Assert.Equal(Shown, patched.GetProperty("note").GetString());
        var notes = await ColumnAsync("SELECT label FROM records WHERE id = $1", row => row.Text("label"), id);
        Assert.Equal([Stored], notes);
    }

    [Fact]
    public async Task Show_The_Text_Again_When_The_Record_Is_Added_Once_More()
    {
        await TranslateAsync();
        await AddAsync(Alice.Id, Stored);
        await Test.Database.ExecuteAsync("DELETE FROM records");
        await AddAsync(Alice.Id, Stored);

        Assert.Equal([Shown], await NotesAsync());
    }

    [Fact]
    public async Task Keep_The_Text_Of_One_User_Out_Of_Another_Users_Notes()
    {
        await TranslateAsync();
        await AddAsync(Bob.Id, Stored);
        await AddAsync(Alice.Id, "ZZ-tea");
        await AddAsync(Alice.Id, null);

        Assert.Equal([Stored], await NotesAsync(AsBob));
        Assert.Equal([null, "ZZ-tea"], await NotesAsync());
    }

    private Task<int> TranslateAsync() =>
        Test.Database.ExecuteAsync(
            "INSERT INTO text_translations (user_id, original, uk) VALUES ($1, $2, $3)",
            Alice.Id,
            Stored,
            Shown
        );

    private Task<int> AddAsync(long userId, string? note) =>
        Test.Database.ExecuteAsync(
            """
            INSERT INTO records (user_id, period_start, period_end, amount_minor, currency, direction, label)
            VALUES ($1, '2026-11-16', '2026-12-16', 100, 'UAH', 'spend', $2)
            """,
            userId,
            note
        );

    private async Task<IReadOnlyList<string?>> NotesAsync(TestSession? session = null) =>
        [
            .. (await ItemsAsync("", session)).Select(item =>
                item.GetProperty("note") is { ValueKind: JsonValueKind.String } note ? note.GetString() : null
            ),
        ];
}
