using System.Globalization;
using System.Text.RegularExpressions;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Reads an amount of a sheet as a whole number of minor units, by its digits alone.</summary>
internal static partial class MinorUnits
{
    /// <summary>Tells whether a text has the shape of an amount.</summary>
    /// <param name="text">The text.</param>
    /// <returns>True for digits with an optional sign and fraction.</returns>
    public static bool IsAmount(string text) => Amount().IsMatch(text);

    /// <summary>Reads an amount.</summary>
    /// <param name="text">The amount.</param>
    /// <param name="exponent">How many decimals the currency has.</param>
    /// <returns>The minor units.</returns>
    /// <exception cref="AmountError">It has another shape, too many decimals or too many digits.</exception>
    public static long Of(string text, int exponent)
    {
        var match = Amount().Match(text);
        var fraction = match.Groups["fraction"].Value;
        if (!match.Success || fraction.Length > exponent)
        {
            throw new AmountError($"not an amount with at most {exponent} decimals");
        }

        var digits = match.Groups["whole"].Value + fraction.PadRight(exponent, '0');
        if (
            !long.TryParse(digits, NumberStyles.None, CultureInfo.InvariantCulture, out var amount)
            || amount > Money.MaxAmount
        )
        {
            throw new AmountError("amount above the largest allowed");
        }

        return match.Groups["sign"].Length > 0 ? -amount : amount;
    }

    [GeneratedRegex(@"\A(?<sign>-?)(?<whole>[0-9]+)(?:\.(?<fraction>[0-9]+))?\z", RegexOptions.ExplicitCapture)]
    private static partial Regex Amount();
}

/// <summary>An amount that no currency can hold.</summary>
/// <param name="message">The rule, never the amount.</param>
internal sealed class AmountError(string message) : Exception(message);
