using MoneyFlow.Server.SheetsImport;
using MoneyFlow.Server.Tests.TestSupport;
using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.Tests.SheetsImport;

/// <summary>The Ukrainian texts that an import writes by itself.</summary>
public sealed class ImportedTextTests(TestDatabase test) : ImportTest(test)
{
    [Fact]
    public async Task Translate_A_Known_Wording_When_Only_Its_Number_Is_New()
    {
        await LoadAsync(WithFirst("""{"label":"ЗЗ-хлеб 2"}"""));
        await Database.ExecuteAsync(
            "INSERT INTO text_translations (user_id, original, uk) VALUES ($1, 'ЗЗ-хлеб 2', 'ЗЗ-хліб 2')",
            Alice.Id
        );
        const string Texts = "SELECT original || ' ' || uk AS name FROM text_translations ORDER BY original";
        var fixture = WithFirst("""{"label":"ЗЗ-хлеб 5"}""");

        var dry = await ImportAsync(fixture, options: new ImportOptions(DryRun: true));
        Assert.Single(await NamesAsync(Texts));
        var counts = await LoadAsync(fixture);

        Assert.Equal((new WordedTexts(1, 0), new WordedTexts(1, 0)), (dry.Counts!.Texts, counts.Texts));
        Assert.Equal(["ЗЗ-хлеб 2 ЗЗ-хліб 2", "ЗЗ-хлеб 5 ЗЗ-хліб 5"], await NamesAsync(Texts));
        Assert.Equal(new WordedTexts(0, 1), (await LoadAsync(WithFirst("""{"label":"ЗЗ-сыр"}"""))).Texts);
    }
}
