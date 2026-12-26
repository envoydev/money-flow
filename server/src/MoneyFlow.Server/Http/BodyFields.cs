using System.Text.Json;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Http;

/// <summary>
/// The fields of one JSON object. A field that is missing, unknown or of another type is refused, never converted or
/// dropped, and the refusal does not say which one.
/// </summary>
internal sealed class BodyFields
{
    private readonly Dictionary<string, JsonElement> _fields;

    private BodyFields(Dictionary<string, JsonElement> fields) => _fields = fields;

    public int Count => _fields.Count;

    /// <summary>Opens a JSON object.</summary>
    /// <param name="element">The object; null when the request has no body.</param>
    /// <param name="known">The names it can have.</param>
    /// <returns>Its fields; of two with one name the last one counts.</returns>
    /// <exception cref="ApiError">It is no object, or has a field with another name.</exception>
    public static BodyFields Of(JsonElement? element, params ReadOnlySpan<string> known)
    {
        if (element is not { ValueKind: JsonValueKind.Object } body)
        {
            throw ApiError.WrongShape();
        }

        var fields = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var property in body.EnumerateObject())
        {
            var name = JsonText.NameOf(property);
            if (!known.Contains(name))
            {
                throw ApiError.WrongShape();
            }

            fields[name] = property.Value;
        }

        return new BodyFields(fields);
    }

    /// <summary>Tells whether a field was sent, `null` included.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>True when it was sent.</returns>
    public bool Has(string name) => _fields.ContainsKey(name);

    /// <summary>Tells whether a field was sent as `null`.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>True for `null`; false for a value and for a missing field.</returns>
    public bool IsNull(string name) =>
        _fields.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.Null;

    /// <summary>Reads a text that must be there.</summary>
    /// <param name="name">Its name.</param>
    /// <param name="length">How many characters it can have; any number when it is not given.</param>
    /// <returns>The text.</returns>
    /// <exception cref="ApiError">It is missing, no text, or of another length.</exception>
    public string Text(string name, TextLength? length = null) =>
        OptionalText(name, length) ?? throw ApiError.WrongShape();

    /// <summary>Reads a text that can be missing.</summary>
    /// <inheritdoc cref="Text" />
    /// <returns>The text, or null when it is missing.</returns>
    public string? OptionalText(string name, TextLength? length = null)
    {
        if (Value(name, JsonValueKind.String) is not { } value)
        {
            return null;
        }

        var text = JsonText.Of(value);

        return length is { } limits && !limits.Fits(text) ? throw ApiError.WrongShape() : text;
    }

    /// <summary>Reads a text that can be missing or `null`.</summary>
    /// <inheritdoc cref="Text" />
    /// <returns>The text, or null when there is none; <see cref="Has" /> tells the two apart.</returns>
    public string? NullableText(string name, TextLength? length = null) =>
        IsNull(name) ? null : OptionalText(name, length);

    /// <summary>Reads a whole number that must be there.</summary>
    /// <param name="name">Its name.</param>
    /// <param name="min">The smallest one.</param>
    /// <param name="max">The largest one.</param>
    /// <returns>The number.</returns>
    /// <exception cref="ApiError">It is missing, no whole number, or out of the range.</exception>
    public long Number(string name, long min, long max) =>
        OptionalNumber(name, min, max) ?? throw ApiError.WrongShape();

    /// <summary>Reads a whole number that can be missing.</summary>
    /// <inheritdoc cref="Number" />
    /// <returns>The number, or null when it is missing.</returns>
    public long? OptionalNumber(string name, long min, long max)
    {
        if (Value(name, JsonValueKind.Number) is not { } value)
        {
            return null;
        }

        var number = WholeNumber.Parse(value.GetRawText());

        return number >= min && number <= max ? number : throw ApiError.WrongShape();
    }

    /// <summary>Reads a whole number that can be missing or `null`.</summary>
    /// <inheritdoc cref="Number" />
    /// <returns>The number, or null when there is none; <see cref="Has" /> tells the two apart.</returns>
    public long? NullableNumber(string name, long min, long max) =>
        IsNull(name) ? null : OptionalNumber(name, min, max);

    /// <summary>Reads a flag that must be there.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>The flag.</returns>
    /// <exception cref="ApiError">It is missing or no flag.</exception>
    public bool Flag(string name) => OptionalFlag(name) ?? throw ApiError.WrongShape();

    /// <summary>Reads a flag that can be missing.</summary>
    /// <inheritdoc cref="Flag" />
    /// <returns>The flag, or null when it is missing.</returns>
    public bool? OptionalFlag(string name) =>
        !_fields.TryGetValue(name, out var value) ? null
        : value.ValueKind is JsonValueKind.True or JsonValueKind.False ? value.GetBoolean()
        : throw ApiError.WrongShape();

    /// <summary>Reads an object or any other value that must be there, for its own check.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>The value.</returns>
    /// <exception cref="ApiError">It is missing.</exception>
    public JsonElement Element(string name) =>
        _fields.TryGetValue(name, out var value) ? value : throw ApiError.WrongShape();

    /// <summary>Reads a list that can be missing.</summary>
    /// <param name="name">Its name.</param>
    /// <param name="max">The largest number of items.</param>
    /// <returns>The items, or null when it is missing.</returns>
    /// <exception cref="ApiError">It is no list or too long.</exception>
    public IReadOnlyList<JsonElement>? OptionalItems(string name, int max)
    {
        if (Value(name, JsonValueKind.Array) is not { } value)
        {
            return null;
        }

        return value.GetArrayLength() <= max ? [.. value.EnumerateArray()] : throw ApiError.WrongShape();
    }

    private JsonElement? Value(string name, JsonValueKind kind) =>
        !_fields.TryGetValue(name, out var value) ? null
        : value.ValueKind == kind ? value
        : throw ApiError.WrongShape();
}

/// <summary>How many characters, counted as code points, a text can have.</summary>
internal readonly record struct TextLength(int Min, int Max)
{
    /// <summary>Checks a text.</summary>
    /// <param name="text">The text.</param>
    /// <returns>True when its length is in the range.</returns>
    public bool Fits(string text) => WebText.CodePoints(text) is var count && count >= Min && count <= Max;
}
