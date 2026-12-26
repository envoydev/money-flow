using System.Text.Json.Serialization;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Records;

/// <summary>What the counted records of one currency add up to.</summary>
/// <param name="row">A row with the currency and <see cref="SumsSql.Columns" />.</param>
internal class CurrencySums(SqlRow row)
{
    [JsonPropertyOrder(-2)]
    public string Currency { get; } = row.Text("currency");

    public long IncomeMinor { get; } = row.Number("income");

    public long SpendMinor { get; } = row.Number("spend");

    public long SavedMinor { get; } = row.Number("saved");

    public long TakenMinor { get; } = row.Number("taken");

    public long SetAsideMinor { get; } = row.Number("set_aside");

    public long CarriedMinor { get; } = row.Number("carried");

    public long PlannedMinor { get; } = row.Number("planned");
}

/// <summary>The sums of the records with one label; a record with two labels is in both lines.</summary>
/// <param name="row">A row with the label, the number of records and the sums.</param>
internal sealed class LabelSums(SqlRow row) : CurrencySums(row)
{
    [JsonPropertyOrder(-3)]
    public string? Label { get; } = row.TextOrNull("label");

    [JsonPropertyOrder(-1)]
    public long Count { get; } = row.Number("count");
}

/// <summary>The sums of the records that a filter finds.</summary>
internal sealed record Summary(long Count, IReadOnlyList<CurrencySums> Totals);
