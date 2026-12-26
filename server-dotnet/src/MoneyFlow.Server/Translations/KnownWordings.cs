using System.Text.RegularExpressions;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Translations;

/// <summary>How many new texts got a Ukrainian text, and how many still have none.</summary>
internal sealed record WordedTexts(int Translated, int Untranslated);

/// <summary>Gives a new text whose words are translated already its Ukrainian text, with its own numbers.</summary>
internal static partial class KnownWordings
{
    private const char Place = '#';

    /// <summary>Translates the new texts of a user as a step of a transaction.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <returns>The counts.</returns>
    public static async Task<WordedTexts> TranslateAsync(ISqlSession session, long userId)
    {
        var originals = await TextStore.UntranslatedAsync(session, userId);
        if (originals.Count == 0)
        {
            return new WordedTexts(0, 0);
        }

        var known = await session.QueryAsync(
            "SELECT original, uk FROM text_translations WHERE user_id = $1",
            row => new TextTranslation(row.Text("original"), row.Text("uk")),
            userId
        );
        var wordings = UkrainianWordings(known);
        var texts = originals.Select(original => Translate(original, wordings)).OfType<TextTranslation>().ToList();
        await TextStore.SaveAsync(session, userId, texts);

        return new WordedTexts(texts.Count, originals.Count - texts.Count);
    }

    /// <summary>The Ukrainian wording of each known one; two that differ leave the wording out.</summary>
    private static Dictionary<string, string> UkrainianWordings(IReadOnlyList<TextTranslation> known) =>
        known
            .Where(KeepsNumbers)
            .GroupBy(text => WordingOf(text.Original), text => WordingOf(text.Uk), StringComparer.Ordinal)
            .Where(wordings => wordings.Distinct(StringComparer.Ordinal).Count() == 1)
            .ToDictionary(wordings => wordings.Key, wordings => wordings.First(), StringComparer.Ordinal);

    /// <summary>Whether each number stands in the same order in both texts, so that none can move or change.</summary>
    private static bool KeepsNumbers(TextTranslation text) =>
        !text.Original.Contains(Place, StringComparison.Ordinal)
        && !text.Uk.Contains(Place, StringComparison.Ordinal)
        && NumbersOf(text.Original).SequenceEqual(NumbersOf(text.Uk), StringComparer.Ordinal);

    private static TextTranslation? Translate(string original, Dictionary<string, string> wordings)
    {
        if (
            original.Contains(Place, StringComparison.Ordinal)
            || !wordings.TryGetValue(WordingOf(original), out var wording)
        )
        {
            return null;
        }

        var numbers = new Queue<string>(NumbersOf(original));
        var uk = string.Concat(wording.Select(c => c == Place ? numbers.Dequeue() : c.ToString()));
        var text = new TextTranslation(original, uk);

        return text.FitsLimits ? text : null;
    }

    private static IEnumerable<string> NumbersOf(string text) => Numbers().Matches(text).Select(match => match.Value);

    private static string WordingOf(string text) => Numbers().Replace(text, Place.ToString());

    [GeneratedRegex("[0-9]+", RegexOptions.CultureInvariant)]
    private static partial Regex Numbers();
}
