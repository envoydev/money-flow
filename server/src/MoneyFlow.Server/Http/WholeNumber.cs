using System.Globalization;

namespace MoneyFlow.Server.Http;

/// <summary>Reads a whole number from its text, so no amount passes through a floating-point type.</summary>
internal static class WholeNumber
{
    private const int MaxDigits = 18;

    /// <summary>Reads a JSON number; `1.0` and `1e2` are whole numbers too.</summary>
    /// <param name="json">The number as JSON spells it.</param>
    /// <returns>The number, or null when it has a fraction or is past 18 digits.</returns>
    public static long? Parse(ReadOnlySpan<char> json)
    {
        var negative = json[0] == '-';
        var unsigned = negative ? json[1..] : json;
        var exponentAt = unsigned.IndexOfAny('e', 'E');
        var mantissa = exponentAt < 0 ? unsigned : unsigned[..exponentAt];
        var pointAt = mantissa.IndexOf('.');
        var fraction = pointAt < 0 ? [] : mantissa[(pointAt + 1)..];
        var whole = pointAt < 0 ? mantissa : mantissa[..pointAt];
        var digits = string.Concat(whole, fraction).TrimStart('0');
        var significant = digits.TrimEnd('0');
        if (significant.Length == 0)
        {
            return 0;
        }

        var exponent = exponentAt < 0 ? 0 : Exponent(unsigned[(exponentAt + 1)..]);
        var zeros = exponent - fraction.Length + (digits.Length - significant.Length);
        if (zeros < 0 || significant.Length + zeros > MaxDigits)
        {
            return null;
        }

        var value = long.Parse(significant + new string('0', (int)zeros), CultureInfo.InvariantCulture);

        return negative ? -value : value;
    }

    /// <summary>An exponent too long to read is out of range whatever it is, so its sign alone matters.</summary>
    private static long Exponent(ReadOnlySpan<char> text) =>
        int.TryParse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var exponent) ? exponent
        : text[0] == '-' ? int.MinValue
        : int.MaxValue;
}
