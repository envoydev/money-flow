using System.Text.Json;
using MoneyFlow.Server.Files;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Reads the records and the balances of an extraction.</summary>
internal static class ExtractionRows
{
    private static readonly IReadOnlyCollection<string> DirectionNames =
    [
        "income",
        "spend",
        "transfer",
        "carry_over",
        "planned",
    ];

    /// <summary>Reads a line of `records.jsonl`.</summary>
    /// <param name="item">The line.</param>
    /// <param name="index">Its position from 0.</param>
    /// <returns>The record.</returns>
    /// <exception cref="ExtractionError">A field is wrong.</exception>
    public static ExtractedRecord ToRecord(JsonElement item, int index)
    {
        var row = new ExtractionFields(NameOf("records.jsonl", item, index), item);

        return new ExtractedRecord(
            row.Text("id"),
            row.NullableDay("date"),
            row.Day("period_start"),
            row.Day("period_end"),
            row.Matching("amount", MinorUnits.IsAmount),
            row.Matching("currency", Money.IsCurrency),
            Directions.Parse(row.OneOf("direction", DirectionNames)),
            row.OptionalText("label"),
            row.Text("category"),
            row.Texts("tags"),
            SourceOf(row)
        );
    }

    /// <summary>Reads a line of `balances.jsonl`.</summary>
    /// <param name="item">The line.</param>
    /// <param name="index">Its position from 0.</param>
    /// <returns>The balance.</returns>
    /// <exception cref="ExtractionError">A field is wrong.</exception>
    public static ExtractedBalance ToBalance(JsonElement item, int index)
    {
        var row = new ExtractionFields(NameOf("balances.jsonl", item, index), item);

        return new ExtractedBalance(
            row.Text("id"),
            row.Day("period_start"),
            row.Day("period_end"),
            row.Matching("amount", MinorUnits.IsAmount),
            row.Matching("currency", Money.IsCurrency),
            row.Text("kind"),
            row.OptionalText("label"),
            SourceOf(row)
        );
    }

    /// <summary>Reads where a row stands in the workbooks.</summary>
    /// <param name="row">The row.</param>
    /// <returns>The place.</returns>
    /// <exception cref="ExtractionError">A field is wrong.</exception>
    public static SourceRef SourceOf(ExtractionFields row)
    {
        var place = row.Child("source");

        return new SourceRef(place.Text("file"), place.Text("sheet"), place.Text("range"), place.OptionalCount("item"));
    }

    private static string NameOf(string file, JsonElement item, int index)
    {
        var id =
            item.ValueKind == JsonValueKind.Object && item.TryGetProperty("id", out var value)
                ? RowFields.TextOf(value)
                : null;

        return $"{file} {id ?? $"line {index + 1}"}";
    }
}
