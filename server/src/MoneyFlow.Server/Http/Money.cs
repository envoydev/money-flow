namespace MoneyFlow.Server.Http;

/// <summary>The rules for an amount, which is always a whole number of minor units.</summary>
internal static class Money
{
    /// <summary>The largest amount: 15 digits.</summary>
    public const long MaxAmount = 999_999_999_999_999;

    /// <summary>Tells whether a text has the shape of a currency code.</summary>
    /// <param name="text">The text.</param>
    /// <returns>True for three capital letters.</returns>
    public static bool IsCurrency(string text) => text.Length == 3 && text.All(char.IsAsciiLetterUpper);

    /// <summary>Reads a currency code that must be there.</summary>
    /// <param name="fields">The body.</param>
    /// <returns>The code; the database knows which ones exist.</returns>
    /// <exception cref="ApiError">It is missing or has another shape.</exception>
    public static string Currency(BodyFields fields) =>
        fields.Text("currency") is var code && IsCurrency(code) ? code : throw ApiError.WrongShape();
}
