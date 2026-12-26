using System.Text.Json;
using MoneyFlow.Server.Files;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.BankAdd;

/// <summary>A payment that the bank has and no sheet, and that the user marked.</summary>
internal sealed record BankRow
{
    private const int MaxLabels = 10;
    private const int MaxBankRef = 100;
    private const int MaxNote = 200;

    private static readonly string[] Currencies = ["UAH", "USD", "EUR"];
    private static readonly string[] Directions = [Spend, "income"];
    private static readonly RowShape<BankRow> Row = new("rows", "bankRef", row => row.BankRef, Parse);

    public const string Spend = "spend";

    public required string BankRef { get; init; }

    public required string Day { get; init; }

    public required long AmountMinor { get; init; }

    public required string Currency { get; init; }

    public required string Direction { get; init; }

    public required string? Note { get; init; }

    public required IReadOnlyList<string> Labels { get; init; }

    /// <summary>Reads a file of payments.</summary>
    /// <param name="text">The text of the file.</param>
    /// <returns>The payments in their order.</returns>
    /// <exception cref="RowFileError">The file or one of its rows is wrong.</exception>
    public static IReadOnlyList<BankRow> ReadAll(string text) => RowFile.Read(text, Row);

    /// <summary>The first wrong field, in this order, is the one that the refusal names.</summary>
    private static BankRow Parse(RowFields row) =>
        new()
        {
            BankRef = row.Text("bankRef") is { Length: > 0 and <= MaxBankRef } bankRef
                ? bankRef
                : throw row.Refuse("bankRef is not a bank id"),
            Day = row.Text("day") is { } day && DayText.IsReal(day) ? day : throw row.Refuse("day is not a real day"),
            AmountMinor = row.Whole("amountMinor") is { } amount and >= 1 and <= Money.MaxAmount
                ? amount
                : throw row.Refuse("amountMinor is not a whole number above 0"),
            Currency = OneOf(Currencies, row, "currency"),
            Direction = OneOf(Directions, row, "direction"),
            Note = NoteOf(row),
            Labels = LabelsOf(row.Find("labels"))
                ?? throw row.Refuse($"labels are not 1 to {MaxLabels} names that a label can have"),
        };

    private static string OneOf(string[] known, RowFields row, string name) =>
        row.Text(name) is { } value && known.Contains(value, StringComparer.Ordinal)
            ? value
            : throw row.Refuse($"{name} is not one of {string.Join(", ", known)}");

    private static string? NoteOf(RowFields row)
    {
        if (row.Find("note") is { ValueKind: JsonValueKind.Null })
        {
            return null;
        }

        var note = row.Text("note") is { } text ? WebText.Trim(text) : null;
        if (note is null || note.Length > MaxNote)
        {
            throw row.Refuse($"note is not a text of at most {MaxNote} characters");
        }

        return note.Length == 0 ? null : note;
    }

    private static List<string>? LabelsOf(JsonElement? value)
    {
        if (value is not { ValueKind: JsonValueKind.Array } list || list.GetArrayLength() is 0 or > MaxLabels)
        {
            return null;
        }

        var names = list.EnumerateArray().Select(LabelOf).ToList();

        return names.Contains(null)
            ? null
            : [.. names.OfType<string>().DistinctBy(WebText.Lower, StringComparer.Ordinal)];
    }

    /// <summary>The refusal of a label can hold it, so the caller says only that a label is wrong.</summary>
    private static string? LabelOf(JsonElement value)
    {
        try
        {
            return RowFields.TextOf(value) is { } text ? NameText.Label(text) : null;
        }
        catch (ApiError)
        {
            return null;
        }
    }
}
