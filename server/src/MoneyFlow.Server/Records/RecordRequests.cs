using System.Text.Json;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Records;

/// <summary>
/// Reads the bodies of the record routes: the shape of every field first, then the rules, in a fixed order.
/// </summary>
internal static class RecordRequests
{
    /// <summary>The longest note after its outer white space is removed, in UTF-16 units.</summary>
    public const int MaxNote = 200;

    private const int MaxLabels = 20;
    private const int MaxLabelItems = 100;

    private static readonly string[] NewFields =
    [
        "occurredOn",
        "amountMinor",
        "currency",
        "direction",
        "note",
        "storageId",
        "saving",
        "category",
        "labels",
        "unsettledCellId",
        "counted",
        "cameBack",
    ];
    private static readonly string[] ChangeFields =
    [
        "category",
        "labels",
        "counted",
        "cameBack",
        "occurredOn",
        "amountMinor",
        "note",
        "storageId",
        "saving",
    ];
    private static readonly TextLength TypedNote = new(0, 1000);
    private static readonly TextLength TypedName = new(0, 200);

    /// <summary>Reads a record to add.</summary>
    /// <param name="input">The request.</param>
    /// <returns>The record.</returns>
    /// <exception cref="ApiError">A rule is broken.</exception>
    public static NewRecord New(RequestInput input)
    {
        var fields = input.Fields(NewFields);

        return Checked(Shape(fields), fields);
    }

    /// <summary>Reads a change of a record.</summary>
    /// <param name="input">The request.</param>
    /// <returns>The change.</returns>
    /// <exception cref="ApiError">A rule is broken.</exception>
    public static RecordChange Change(RequestInput input)
    {
        var fields = input.Fields(ChangeFields);
        if (!fields.Has("category") || !fields.Has("labels"))
        {
            throw ApiError.WrongShape();
        }

        var category = fields.NullableText("category", TypedName);
        var labels = Labels(fields);
        var (counted, cameBack) = (fields.OptionalFlag("counted"), fields.OptionalFlag("cameBack"));
        var correction = ReadCorrection(fields);

        return new RecordChange(Classify(category, labels) with { Counted = counted, CameBack = cameBack }, correction);
    }

    private static NewRecord Shape(BodyFields fields)
    {
        var day = Day(fields.Text("occurredOn"));
        var amount = Amount(fields) ?? throw ApiError.WrongShape();
        var currency = Money.Currency(fields);
        var direction = Directions.Find(fields.Text("direction")) ?? throw ApiError.WrongShape();

        return new NewRecord(day, amount, currency, direction)
        {
            Marks = new Marks(null, [], fields.OptionalFlag("counted"), fields.OptionalFlag("cameBack")),
            StorageId = fields.OptionalNumber("storageId", 1, Money.MaxAmount),
            UnsettledCellId = fields.OptionalNumber("unsettledCellId", 1, Money.MaxAmount),
        };
    }

    private static NewRecord Checked(NewRecord shaped, BodyFields fields)
    {
        var note = fields.OptionalText("note", TypedNote);
        var saving = SavingRule.Typed(fields);
        var category = fields.NullableText("category", TypedName);
        var labels = Labels(fields);
        DayText.Real(shaped.OccurredOn, "occurredOn");
        var names = Classify(category, labels);

        return shaped with
        {
            Marks = shaped.Marks with { Category = names.Category, Labels = names.Labels },
            Note = Note(note),
            Saving = SavingRule.Name(saving),
        };
    }

    private static Correction? ReadCorrection(BodyFields fields)
    {
        var day = fields.OptionalText("occurredOn") is { } typed ? Day(typed) : null;
        var amount = Amount(fields);
        var note = fields.NullableText("note", TypedNote);
        var storage = fields.NullableNumber("storageId", 1, Money.MaxAmount);
        var saving = SavingRule.Typed(fields);
        if (day is not null)
        {
            DayText.Real(day, "occurredOn");
        }

        var correction = new Correction
        {
            OccurredOn = day,
            AmountMinor = amount,
            Note = fields.Has("note") ? new Named<string?>(Note(note)) : null,
            StorageId = fields.Has("storageId") ? new Named<long?>(storage) : null,
            Saving = fields.Has("saving") ? new Named<string?>(SavingRule.Name(saving)) : null,
        };

        return correction == new Correction() ? null : correction;
    }

    private static string Day(string typed) => DayText.HasShape(typed) ? typed : throw ApiError.WrongShape();

    private static long? Amount(BodyFields fields) =>
        fields.OptionalNumber("amountMinor", -Money.MaxAmount, Money.MaxAmount) is var amount && amount != 0
            ? amount
            : throw ApiError.WrongShape();

    private static List<string> Labels(BodyFields fields) =>
        [.. (fields.OptionalItems("labels", MaxLabelItems) ?? []).Select(Label)];

    private static string Label(JsonElement item) =>
        item.ValueKind == JsonValueKind.String && JsonText.Of(item) is var text && TypedName.Fits(text)
            ? text
            : throw ApiError.WrongShape();

    private static Marks Classify(string? category, List<string> labels)
    {
        var name = category is null ? null : NameText.Category(category);
        var names = labels.Select(NameText.Label).Distinct(StringComparer.Ordinal).ToList();

        return names.Count <= MaxLabels
            ? new Marks(name, names, null, null)
            : throw ApiError.OverLimit(Reason.TooManyLabels, $"A record takes at most {MaxLabels} labels.", MaxLabels);
    }

    private static string? Note(string? typed)
    {
        var note = WebText.Trim(typed ?? string.Empty);
        if (note.Length > MaxNote)
        {
            throw ApiError.OverLimit(Reason.NoteTooLong, $"A note must be at most {MaxNote} characters.", MaxNote);
        }

        return note.Length == 0 ? null : note;
    }
}
