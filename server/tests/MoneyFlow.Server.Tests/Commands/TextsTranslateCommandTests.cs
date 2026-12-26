using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class TextsTranslateCommandTests(TestDatabase test) : FileCommandTest(test)
{
    private const string BadUk = "uk is not a text of 1 to 200 characters with no space at an end";

    private static readonly object Bread = new { original = "ЗЗ-хлеб", uk = "ЗЗ-хліб" };
    private static readonly object Light = new { original = "ЗЗ-свет ", uk = "ЗЗ-світло" };

    public static TheoryData<string, string> BadFiles =>
        new()
        {
            { "{ЗЗ", "it is not JSON" },
            { """{"original":"ЗЗ-хлеб"}""", "it holds no list of texts" },
            { "[]", "it holds no list of texts" },
            { """[{"original":"ЗЗ-а","uk":"ЗЗ-а"},"ЗЗ-хлеб"]""", "row 2: it is not an object" },
            { """[{"original":"ЗЗ-а","uk":"ЗЗ-а"},{"original":"ЗЗ-сыр"}]""", $"row 2: {BadUk}" },
            { $$"""[{"original":"ЗЗ-а","uk":"{{new string('х', 201)}}"}]""", $"row 1: {BadUk}" },
            { """[{"original":"ЗЗ-а","uk":"ЗЗ-хліб\n"}]""", $"row 1: {BadUk}" },
            { """[{"original":"","uk":"ЗЗ-хліб"}]""", "row 1: original is not a text of 1 to 500 characters" },
            {
                """[{"original":"ЗЗ-а","uk":"ЗЗ-а"},{"original":"ЗЗ-б","uk":"ЗЗ-б"},{"original":"ЗЗ-а","uk":"ЗЗ-в"}]""",
                "row 3: an earlier row has the same original"
            },
        };

    [Fact]
    public async Task Add_Each_Text_Once_When_The_File_Is_Loaded_Twice()
    {
        var first = await LoadAsync(new[] { Bread, Light });

        Assert.Equal((0, "added 2, changed 0, same 0\nno translation yet: 0 texts"), (first.Code, first.Text));
        Assert.Equal([$"{Alice.Id}|ЗЗ-свет |ЗЗ-світло", $"{Alice.Id}|ЗЗ-хлеб|ЗЗ-хліб"], await StoredAsync());
        Assert.Equal("added 0, changed 0, same 2", (await LoadAsync(new[] { Bread, Light })).Out[0]);
    }

    [Fact]
    public async Task Keep_A_Text_The_File_Leaves_Out_When_Another_Changes()
    {
        await LoadAsync(new[] { Bread, Light });

        var run = await LoadAsync(new[] { new { original = "ЗЗ-хлеб", uk = "ЗЗ-хлібина" } });

        Assert.Equal("added 0, changed 1, same 0", run.Out[0]);
        Assert.Equal([$"{Alice.Id}|ЗЗ-свет |ЗЗ-світло", $"{Alice.Id}|ЗЗ-хлеб|ЗЗ-хлібина"], await StoredAsync());
    }

    [Fact]
    public async Task Save_Nothing_When_It_Is_A_Dry_Run()
    {
        await AddNoteAsync(Alice, "ЗЗ-хлеб");

        var run = await LoadAsync(new[] { Bread }, "--dry-run");

        Assert.Equal(
            (0, "added 1, changed 0, same 0\nno translation yet: 0 texts\ndry run - nothing saved"),
            (run.Code, run.Text)
        );
        Assert.Empty(await StoredAsync());
    }

    [Fact]
    public async Task Count_The_Different_Cyrillic_Texts_When_They_Have_No_Translation()
    {
        var bob = await TestUsers.AddAsync(Test.Database, "bob");
        foreach (var note in (string?[])["ЗЗ-хлеб", "ЗЗ-сыр", "ЗЗ-сыр", "ZZ-tea", null])
        {
            await AddNoteAsync(Alice, note);
        }

        await AddNoteAsync(bob, "ЗЗ-чужое");
        await Test.Database.ExecuteAsync(
            """
            INSERT INTO balances (user_id, period_start, period_end, kind, label, amount_minor, currency)
            VALUES ($1, '2026-11-16', '2026-12-15', 'pot', 'ЗЗ-отпуск', 100, 'UAH')
            """,
            Alice.Id
        );

        Assert.Equal("no translation yet: 2 texts", (await LoadAsync(new[] { Bread })).Out[1]);
    }

    [Fact]
    public async Task Load_For_The_Named_User_When_There_Are_Two()
    {
        var bob = await TestUsers.AddAsync(Test.Database, "bob");

        await LoadForAsync(" Bob ", new[] { Bread });

        Assert.Equal([$"{bob.Id}|ЗЗ-хлеб|ЗЗ-хліб"], await StoredAsync());
    }

    [Theory]
    [MemberData(nameof(BadFiles))]
    public async Task Save_Nothing_When_The_File_Is_Wrong(string content, string reason)
    {
        var run = await LoadAsync(content);

        Assert.Equal((1, $"bad file - {reason} - nothing saved"), (run.Code, run.Text));
        Assert.Empty(await StoredAsync());
    }

    [Fact]
    public async Task Show_No_Text_When_The_Database_Refuses_One()
    {
        var run = await LoadAsync("""[{"original":"ЗЗ\u0000хлеб","uk":"ЗЗ-хліб"}]""");

        Assert.Equal(1, run.Code);
        Assert.Matches(@"\Atranslating failed: database error \w+ - nothing saved\z", run.Text);
    }

    [Fact]
    public async Task Refuse_When_The_User_Or_The_Arguments_Are_Unknown()
    {
        var unknown = await LoadForAsync("zz-nobody", new[] { Bread });
        var extra = await LoadAsync(new[] { Bread }, "one-more");

        Assert.Equal((1, "no user zz-nobody - nothing saved"), (unknown.Code, unknown.Text));
        Assert.Equal(
            (1, "usage: money-flow texts:translate <username> <texts.json> [--dry-run]"),
            (extra.Code, extra.Text)
        );
    }

    private protected override Task<int> CommandAsync(string[] args, CommandTools tools) =>
        TextsTranslateCommand.RunAsync(args, tools);

    private Task<IReadOnlyList<string>> StoredAsync() =>
        Test.Database.QueryAsync(
            """
            SELECT user_id || '|' || original || '|' || uk AS line FROM text_translations ORDER BY original
            """,
            row => row.Text("line")
        );

    private Task<int> AddNoteAsync(TestUser user, string? note) =>
        Test.Database.ExecuteAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
            VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', 'spend', $2)
            """,
            user.Id,
            note
        );
}
