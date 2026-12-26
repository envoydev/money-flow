using System.Globalization;

namespace MoneyFlow.Server.Http;

/// <summary>The `{id}` in the path of a request.</summary>
/// <param name="Value">The id.</param>
internal readonly record struct RowId(long Value)
{
    private const string Place = "id";
    private const int MaxDigits = 15;

    /// <summary>Lets a route take the id as a parameter.</summary>
    /// <param name="context">The request.</param>
    /// <returns>The id.</returns>
    /// <exception cref="ApiError">The text is no id.</exception>
    public static ValueTask<RowId> BindAsync(HttpContext context) =>
        ValueTask.FromResult(Parse(context.GetRouteValue(Place) as string ?? string.Empty));

    /// <summary>Tells whether a text is an id: 1 to 15 digits with no zero in front.</summary>
    /// <param name="text">The text.</param>
    /// <returns>True for an id.</returns>
    public static bool Fits(string text) =>
        text.Length is > 0 and <= MaxDigits && text[0] != '0' && text.All(char.IsAsciiDigit);

    private static RowId Parse(string text) =>
        Fits(text) ? new RowId(long.Parse(text, CultureInfo.InvariantCulture)) : throw ApiError.WrongShape();
}
