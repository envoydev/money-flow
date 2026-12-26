using MoneyFlow.Server.Tests.TestSupport;
using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.Tests.Translations;

public sealed class KnownWordingsTests(TestDatabase test) : IClassFixture<TestDatabase>, IAsyncLifetime
{
    private TestUser _alice = null!;

    public async ValueTask InitializeAsync()
    {
        await test.ClearUsersAsync();
        _alice = await TestUsers.AddAsync(test.Database, "alice");
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Fact]
    public async Task Use_The_Numbers_Of_The_New_Text_When_Its_Words_Are_Known()
    {
        await KnowAsync(_alice, "ЗЗ-хлеб 2 шт 30", "ЗЗ-хліб 2 шт 30");
        await AddNoteAsync(_alice, "ЗЗ-хлеб 5 шт 41");

        Assert.Equal(new WordedTexts(1, 0), await TranslateAsync());
        Assert.Equal("ЗЗ-хліб 5 шт 41", await UkOfAsync("ЗЗ-хлеб 5 шт 41"));
        Assert.Equal(new WordedTexts(0, 0), await TranslateAsync());
    }

    [Theory]
    [InlineData("ЗЗ-хлеб 2 шт 30|ЗЗ-хліб 30 за 2 шт")]
    [InlineData("ЗЗ-хлеб 2 шт 30|ЗЗ-хліб 2 шт")]
    [InlineData("ЗЗ-хлеб 2 шт 30|ЗЗ-хліб 2 шт 30", "ЗЗ-хлеб 3 шт 30|ЗЗ-булка 3 шт 30")]
    [InlineData("ЗЗ-сыр 2 шт 30|ЗЗ-сир 2 шт 30")]
    public async Task Leave_The_Text_New_When_No_Wording_Is_Sure(params string[] known)
    {
        foreach (var pair in known.Select(text => text.Split('|')))
        {
            await KnowAsync(_alice, pair[0], pair[1]);
        }

        await AddNoteAsync(_alice, "ЗЗ-хлеб 5 шт 41");

        Assert.Equal(new WordedTexts(0, 1), await TranslateAsync());
        Assert.Null(await UkOfAsync("ЗЗ-хлеб 5 шт 41"));
    }

    [Fact]
    public async Task Use_No_Text_When_It_Is_Of_Another_User()
    {
        var bob = await TestUsers.AddAsync(test.Database, "bob");
        await KnowAsync(bob, "ЗЗ-хлеб 2", "ЗЗ-хліб 2");
        await AddNoteAsync(_alice, "ЗЗ-хлеб 5");
        await AddNoteAsync(bob, "ЗЗ-хлеб 7");

        Assert.Equal(new WordedTexts(0, 1), await TranslateAsync());
    }

    [Fact]
    public async Task Leave_The_Text_New_When_It_Holds_The_Sign_For_A_Number()
    {
        await KnowAsync(_alice, "ЗЗ-хлеб 2", "ЗЗ-хліб 2");
        await AddNoteAsync(_alice, "ЗЗ-хлеб #");

        Assert.Equal(new WordedTexts(0, 1), await TranslateAsync());
    }

    [Fact]
    public async Task Leave_The_Text_New_When_Its_Translation_Is_Too_Long()
    {
        await KnowAsync(_alice, "ЗЗ-хлеб 2", $"ЗЗ-{new string('х', 190)} 2");
        await AddNoteAsync(_alice, "ЗЗ-хлеб 34567");
        await AddNoteAsync(_alice, "ЗЗ-хлеб 3456789");

        Assert.Equal(new WordedTexts(1, 1), await TranslateAsync());
        Assert.Equal(199, (await UkOfAsync("ЗЗ-хлеб 34567"))?.Length);
    }

    private Task<WordedTexts> TranslateAsync() =>
        test.Database.InTransactionAsync(session => KnownWordings.TranslateAsync(session, _alice.Id));

    private Task<SavedTexts> KnowAsync(TestUser user, string original, string uk) =>
        test.Database.InTransactionAsync(session =>
            TextStore.SaveAsync(session, user.Id, [new TextTranslation(original, uk)])
        );

    private Task<int> AddNoteAsync(TestUser user, string note) =>
        test.Database.ExecuteAsync(
            """
            INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction, label)
            VALUES ($1, '2026-11-20', '2026-11-16', '2026-12-15', 100, 'UAH', 'spend', $2)
            """,
            user.Id,
            note
        );

    private async Task<string?> UkOfAsync(string original)
    {
        var found = await test.Database.QueryAsync(
            "SELECT uk FROM text_translations WHERE user_id = $1 AND original = $2",
            row => row.Text("uk"),
            _alice.Id,
            original
        );

        return found.SingleOrDefault();
    }
}
