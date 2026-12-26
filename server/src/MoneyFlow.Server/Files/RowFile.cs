using System.Text.Json;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Files;

/// <summary>
/// A JSON file with a list of rows. An error names a row by its position and never shows what the row holds.
/// </summary>
internal static class RowFile
{
    /// <summary>Reads the rows and refuses two with the same key.</summary>
    /// <typeparam name="T">A row.</typeparam>
    /// <param name="text">The text of the file.</param>
    /// <param name="shape">How a row is read.</param>
    /// <returns>The rows in their order.</returns>
    /// <exception cref="RowFileError">The file or one of its rows is wrong.</exception>
    public static IReadOnlyList<T> Read<T>(string text, RowShape<T> shape)
    {
        var list = Parse(text);
        if (list.ValueKind != JsonValueKind.Array || (shape.RefusesEmpty && list.GetArrayLength() == 0))
        {
            throw new RowFileError($"it holds no list of {shape.What}");
        }

        var rows = list.EnumerateArray().Select((row, index) => shape.Parse(new RowFields(row, index + 1))).ToList();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (index, row) in rows.Index())
        {
            if (!seen.Add(shape.KeyOf(row)))
            {
                throw new RowFileError($"row {index + 1}: an earlier row has the same {shape.Key}");
            }
        }

        return rows;
    }

    private static JsonElement Parse(string text)
    {
        try
        {
            return JsonElement.Parse(text);
        }
        catch (JsonException)
        {
            // The message of the parser can quote the file.
            throw new RowFileError("it is not JSON");
        }
    }
}

/// <summary>How the rows of a file are read.</summary>
/// <typeparam name="T">A row.</typeparam>
/// <param name="What">What the list holds.</param>
/// <param name="Key">The name of the field that no two rows share.</param>
/// <param name="KeyOf">Reads that field.</param>
/// <param name="Parse">Reads one row.</param>
internal sealed record RowShape<T>(string What, string Key, Func<T, string> KeyOf, Func<RowFields, T> Parse)
{
    /// <summary>Whether a list with no row is refused.</summary>
    public bool RefusesEmpty { get; init; }
}

/// <summary>The fields of one row.</summary>
internal sealed class RowFields
{
    private readonly JsonElement _row;
    private readonly int _position;

    /// <summary>Takes a row.</summary>
    /// <param name="row">The row.</param>
    /// <param name="position">Its position from 1.</param>
    /// <exception cref="RowFileError">It is no object.</exception>
    public RowFields(JsonElement row, int position)
    {
        _row = row;
        _position = position;
        // JavaScript calls a list an object too, so a list is refused by its first missing field.
        if (row.ValueKind is not (JsonValueKind.Object or JsonValueKind.Array))
        {
            throw Refuse("it is not an object");
        }
    }

    /// <summary>Refuses the row.</summary>
    /// <param name="what">What is wrong with it.</param>
    /// <returns>The error to throw.</returns>
    public RowFileError Refuse(string what) => new($"row {_position}: {what}");

    /// <summary>Finds a field.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>The value, or null when the row does not have it.</returns>
    public JsonElement? Find(string name) =>
        _row.ValueKind == JsonValueKind.Object && _row.TryGetProperty(name, out var value) ? value : null;

    /// <summary>Reads a text.</summary>
    /// <param name="name">The name of the field.</param>
    /// <returns>The text, or null when the field is something else.</returns>
    public string? Text(string name) => Find(name) is { } value ? TextOf(value) : null;

    /// <summary>Reads a whole number.</summary>
    /// <param name="name">The name of the field.</param>
    /// <returns>The number, or null when the field is something else.</returns>
    public long? Whole(string name) =>
        Find(name) is { ValueKind: JsonValueKind.Number } value ? WholeNumber.Parse(value.GetRawText()) : null;

    /// <summary>Reads the text of a value.</summary>
    /// <param name="value">The value.</param>
    /// <returns>The text, or null when it is something else.</returns>
    public static string? TextOf(JsonElement value) =>
        value.ValueKind == JsonValueKind.String ? JsonText.Of(value) : null;
}

/// <summary>A file of rows that is refused.</summary>
/// <param name="message">The place and the rule, never what the file holds.</param>
internal sealed class RowFileError(string message) : Exception(message);
