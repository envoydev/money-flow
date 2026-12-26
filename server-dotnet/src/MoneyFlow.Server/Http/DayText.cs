using System.Globalization;

namespace MoneyFlow.Server.Http;

/// <summary>A day as the API spells it, `YYYY-MM-DD`.</summary>
internal static class DayText
{
    private const int Length = 10;

    /// <summary>Tells whether a text has the shape of a day; 30 February has it too.</summary>
    /// <param name="value">The text.</param>
    /// <returns>True for four, two and two digits.</returns>
    public static bool HasShape(string value) =>
        value.Length == Length
        && value.Index().All(at => at.Index is 4 or 7 ? at.Item == '-' : char.IsAsciiDigit(at.Item));

    /// <summary>Tells whether a text is a day of the calendar.</summary>
    /// <param name="value">The text.</param>
    /// <returns>True for a real day.</returns>
    public static bool IsReal(string value) =>
        HasShape(value)
        && DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

    /// <summary>Checks a day that has the right shape.</summary>
    /// <param name="value">The day.</param>
    /// <param name="name">What the request calls it.</param>
    /// <returns>The same day.</returns>
    /// <exception cref="ApiError">It is not in the calendar.</exception>
    public static string Real(string value, string name) =>
        IsReal(value) ? value : throw ApiError.Invalid(Reason.NotADay, $"{name} must be a real day.");
}
