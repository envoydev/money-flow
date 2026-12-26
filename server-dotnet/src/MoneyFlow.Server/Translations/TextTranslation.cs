using MoneyFlow.Server.Files;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Translations;

/// <summary>A stored note or balance name, byte for byte, and the Ukrainian text that the app shows for it.</summary>
/// <param name="Original">The stored text.</param>
/// <param name="Uk">The Ukrainian text.</param>
internal sealed record TextTranslation(string Original, string Uk)
{
    private const int MaxOriginal = 500;

    /// <summary>The length of the note field of the app.</summary>
    private const int MaxShown = 200;

    private static readonly RowShape<TextTranslation> Row = new("texts", "original", row => row.Original, Parse)
    {
        RefusesEmpty = true,
    };

    /// <summary>Whether the table takes the pair; a Ukrainian text also fits the note field of the app.</summary>
    public bool FitsLimits => IsOriginal(Original) && IsShown(Uk);

    /// <summary>Reads a file of texts.</summary>
    /// <param name="text">The text of the file.</param>
    /// <returns>The texts in their order.</returns>
    /// <exception cref="RowFileError">The file or one of its rows is wrong.</exception>
    public static IReadOnlyList<TextTranslation> ReadAll(string text) => RowFile.Read(text, Row);

    private static TextTranslation Parse(RowFields row)
    {
        var original = row.Text("original");
        if (original is null || !IsOriginal(original))
        {
            throw row.Refuse($"original is not a text of 1 to {MaxOriginal} characters");
        }

        var uk = row.Text("uk");

        return uk is not null && IsShown(uk)
            ? new TextTranslation(original, uk)
            : throw row.Refuse($"uk is not a text of 1 to {MaxShown} characters with no space at an end");
    }

    private static bool IsOriginal(string text) => text.Length is > 0 and <= MaxOriginal;

    private static bool IsShown(string text) => text.Length is > 0 and <= MaxShown && text == WebText.Trim(text);
}
