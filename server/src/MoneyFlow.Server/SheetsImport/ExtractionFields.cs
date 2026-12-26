using System.Text.Json;
using MoneyFlow.Server.Files;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>The fields of one object of the extraction. An error names the place and the field, never the value.</summary>
internal sealed class ExtractionFields
{
    private readonly string _where;
    private readonly JsonElement _fields;

    /// <summary>Takes an object.</summary>
    /// <param name="where">How an error names it.</param>
    /// <param name="value">The object, or null where there is none.</param>
    /// <exception cref="ExtractionError">It is no object.</exception>
    public ExtractionFields(string where, JsonElement? value)
    {
        if (value is not { ValueKind: JsonValueKind.Object } fields)
        {
            throw new ExtractionError($"{where}: not an object");
        }

        _where = where;
        _fields = fields;
    }

    /// <summary>Tells whether a field is there.</summary>
    public bool Has(string field) => Find(field) is not null;

    /// <summary>Tells whether a field is there and holds null.</summary>
    public bool IsNull(string field) => Find(field) is { ValueKind: JsonValueKind.Null };

    /// <summary>Reads a text.</summary>
    public string Text(string field) => TextOf(field) ?? throw Bad(field);

    /// <summary>Reads a text that can be null or missing.</summary>
    public string? OptionalText(string field) => !Has(field) || IsNull(field) ? null : Text(field);

    /// <summary>Reads a text that can be null but not missing.</summary>
    public string? NullableText(string field) => IsNull(field) ? null : Text(field);

    /// <summary>Reads a yes or a no.</summary>
    public bool Flag(string field) =>
        Find(field)?.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => throw Bad(field),
        };

    /// <summary>Reads a day of the calendar.</summary>
    public string Day(string field) => Matching(field, DayText.IsReal);

    /// <summary>Reads a day that can be null but not missing.</summary>
    public string? NullableDay(string field) => IsNull(field) ? null : Day(field);

    /// <summary>Reads a text that keeps to a rule.</summary>
    public string Matching(string field, Func<string, bool> rule) =>
        TextOf(field) is { } text && rule(text) ? text : throw Bad(field);

    /// <summary>Reads one of the known names.</summary>
    public string OneOf(string field, IReadOnlyCollection<string> allowed) => Matching(field, allowed.Contains);

    /// <summary>Reads one of the known names, or null.</summary>
    public string? NullableOneOf(string field, IReadOnlyCollection<string> allowed) =>
        IsNull(field) ? null : OneOf(field, allowed);

    /// <summary>Reads a list.</summary>
    public IReadOnlyList<JsonElement> List(string field) =>
        Find(field) is { ValueKind: JsonValueKind.Array } list ? [.. list.EnumerateArray()] : throw Bad(field);

    /// <summary>Reads a list of texts.</summary>
    public IReadOnlyList<string> Texts(string field) =>
        [.. List(field).Select(item => RowFields.TextOf(item) ?? throw Bad(field))];

    /// <summary>Reads a count; a missing one is 0.</summary>
    public long OptionalCount(string field)
    {
        if (!Has(field))
        {
            return 0;
        }

        return WholeOf(field) is { } count and >= 0 ? count : throw Bad(field);
    }

    /// <summary>Reads an amount in minor units.</summary>
    public long AmountMinor(string field) =>
        WholeOf(field) is { } amount and >= -Money.MaxAmount and <= Money.MaxAmount ? amount : throw Bad(field);

    /// <summary>Reads an object.</summary>
    public ExtractionFields Child(string field) => new($"{_where} {field}", Find(field));

    private JsonElement? Find(string field) => _fields.TryGetProperty(field, out var value) ? value : null;

    private string? TextOf(string field) => Find(field) is { } value ? RowFields.TextOf(value) : null;

    private long? WholeOf(string field) =>
        Find(field) is { ValueKind: JsonValueKind.Number } value ? WholeNumber.Parse(value.GetRawText()) : null;

    private ExtractionError Bad(string field) => new($"{_where}: bad {field}");
}
