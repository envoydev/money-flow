using System.Buffers.Text;
using System.Text;
using System.Text.Json;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Records;

/// <summary>Where a page of the list ended: the sort key of its last record.</summary>
/// <param name="PeriodStart">The first day of its period.</param>
/// <param name="Day">Its day, or the start of its period when it has none.</param>
/// <param name="Id">Its id.</param>
internal sealed record RecordPosition(string PeriodStart, string Day, long Id);

/// <summary>A position as the client holds it: base64url text of `{"d":…,"o":…,"i":…}`.</summary>
internal static class RecordCursor
{
    private const int Quantum = 4;

    /// <summary>Writes the position after a record.</summary>
    /// <param name="last">The last record of the page.</param>
    /// <returns>The text.</returns>
    public static string Encode(MoneyRecord last) =>
        Base64Url.EncodeToString(
            Encoding.UTF8.GetBytes(
                $$"""{"d":"{{last.PeriodStart}}","o":"{{last.OccurredOn ?? last.PeriodStart}}","i":{{last.Id}}}"""
            )
        );

    /// <summary>Reads a cursor that a client sent back, which it can have damaged.</summary>
    /// <param name="cursor">The text, of the base64url alphabet.</param>
    /// <returns>The position.</returns>
    /// <exception cref="ApiError">It holds no position.</exception>
    public static RecordPosition Decode(string cursor)
    {
        try
        {
            return Read(JsonElement.Parse(Encoding.UTF8.GetString(Bytes(cursor)))) ?? throw Invalid();
        }
        catch (JsonException)
        {
            throw Invalid();
        }
    }

    /// <summary>A last character that makes no whole byte is dropped, as the server before this one dropped it.</summary>
    private static byte[] Bytes(string cursor)
    {
        var whole = cursor.Length % Quantum == 1 ? cursor[..^1] : cursor;
        var standard = whole.Replace('-', '+').Replace('_', '/');

        return Convert.FromBase64String(standard.PadRight((standard.Length + 3) / Quantum * Quantum, '='));
    }

    private static RecordPosition? Read(JsonElement parsed)
    {
        if (parsed.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var periodStart = Day(parsed, "d");
        var day = Day(parsed, "o");
        var id = parsed.TryGetProperty("i", out var number) ? Id(number) : null;

        return periodStart is null || day is null || id is null ? null : new RecordPosition(periodStart, day, id.Value);
    }

    private static string? Day(JsonElement parsed, string name) =>
        parsed.TryGetProperty(name, out var value)
        && value.ValueKind == JsonValueKind.String
        && JsonText.Of(value) is var text
        && DayText.IsReal(text)
            ? text
            : null;

    private static long? Id(JsonElement number) =>
        number.ValueKind == JsonValueKind.Number
        && WholeNumber.Parse(number.GetRawText()) is { } id
        && id is >= 1 and <= Money.MaxAmount
            ? id
            : null;

    private static ApiError Invalid() => ApiError.Invalid(Reason.CursorInvalid, "The page cursor is not valid.");
}
