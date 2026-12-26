using System.Globalization;
using System.Text;

namespace MoneyFlow.Server.Text;

/// <summary>Text rules that give the same result as the browser and the Node server before this one.</summary>
internal static class WebText
{
    private const char ByteOrderMark = '\uFEFF';
    private const char NextLine = '\u0085';
    private const char Sigma = '\u03A3';
    private const char FinalSigma = '\u03C2';
    private const string DottedCapitalI = "\u0130";
    private const string SmallIWithDot = "i\u0307";

    /// <summary>Removes the white space that `String.prototype.trim` removes.</summary>
    /// <param name="value">The text.</param>
    /// <returns>The text with no white space at its ends.</returns>
    public static string Trim(string value)
    {
        var start = 0;
        var end = value.Length;
        while (start < end && IsWebSpace(value[start]))
        {
            start++;
        }

        while (end > start && IsWebSpace(value[end - 1]))
        {
            end--;
        }

        return value[start..end];
    }

    /// <summary>Lower-cases as `String.prototype.toLowerCase` does, its two special letters included.</summary>
    /// <param name="value">The text.</param>
    /// <returns>The lower-case text.</returns>
    public static string Lower(string value)
    {
        var lower = value.ToLowerInvariant();
        if (value.Contains(Sigma, StringComparison.Ordinal))
        {
            lower = WithFinalSigmas(value, lower);
        }

        return value.Contains(DottedCapitalI, StringComparison.Ordinal) ? LowerDottedI(value, lower) : lower;
    }

    /// <summary>Counts code points, as the length limits of the API do.</summary>
    /// <param name="value">The text.</param>
    /// <returns>The number of code points; a lone surrogate counts as one.</returns>
    public static int CodePoints(string value)
    {
        var pairs = 0;
        for (var i = 1; i < value.Length; i++)
        {
            if (char.IsSurrogatePair(value[i - 1], value[i]))
            {
                pairs++;
            }
        }

        return value.Length - pairs;
    }

    /// <summary>Puts U+FFFD in place of each lone surrogate, as an UTF-8 encoder does.</summary>
    /// <param name="value">The text.</param>
    /// <returns>A text that PostgreSQL can store.</returns>
    public static string WellFormed(string value)
    {
        var text = new StringBuilder(value.Length);
        foreach (var rune in value.EnumerateRunes())
        {
            text.Append(rune);
        }

        return text.ToString();
    }

    private static bool IsWebSpace(char c) => c == ByteOrderMark || (c != NextLine && char.IsWhiteSpace(c));

    private static string WithFinalSigmas(string value, string lower)
    {
        var letters = lower.ToCharArray();
        for (var i = 0; i < value.Length; i++)
        {
            if (value[i] == Sigma && FollowsLetter(value, i) && !PrecedesLetter(value, i))
            {
                letters[i] = FinalSigma;
            }
        }

        return new string(letters);
    }

    private static bool FollowsLetter(string value, int index)
    {
        var i = index - 1;
        while (i >= 0 && IsCaseIgnorable(value[i]))
        {
            i--;
        }

        return i >= 0 && IsCased(value[i]);
    }

    private static bool PrecedesLetter(string value, int index)
    {
        var i = index + 1;
        while (i < value.Length && IsCaseIgnorable(value[i]))
        {
            i++;
        }

        return i < value.Length && IsCased(value[i]);
    }

    private static bool IsCased(char c) =>
        char.GetUnicodeCategory(c)
            is UnicodeCategory.UppercaseLetter
                or UnicodeCategory.LowercaseLetter
                or UnicodeCategory.TitlecaseLetter;

    private static bool IsCaseIgnorable(char c) =>
        c is '\'' or '.' or ':' or '\u00B7' or '\u2019'
        || char.GetUnicodeCategory(c)
            is UnicodeCategory.NonSpacingMark
                or UnicodeCategory.EnclosingMark
                or UnicodeCategory.Format
                or UnicodeCategory.ModifierLetter
                or UnicodeCategory.ModifierSymbol;

    private static string LowerDottedI(string value, string lower)
    {
        var text = new StringBuilder(value.Length + 1);
        for (var i = 0; i < value.Length; i++)
        {
            if (value[i] == DottedCapitalI[0])
            {
                text.Append(SmallIWithDot);
            }
            else
            {
                text.Append(lower[i]);
            }
        }

        return text.ToString();
    }
}
