using MoneyFlow.Server.Db;
using MoneyFlow.Server.Periods;

namespace MoneyFlow.Server.Records;

/// <summary>One income, spend, transfer, carry-over or planned bill, as the API shows it.</summary>
/// <param name="row">A row with <see cref="RecordSql.Columns" />.</param>
internal class MoneyRecord(SqlRow row)
{
    public long Id { get; } = row.Number("id");

    public string? OccurredOn { get; } = row.DayOrNull("occurred_on");

    public string PeriodStart { get; } = row.Day("period_start");

    public string PeriodEnd { get; } = row.Day("period_end");

    public long AmountMinor { get; } = row.Number("amount_minor");

    public string Currency { get; } = row.Text("currency");

    public Direction Direction { get; } = Directions.Parse(row.Text("direction"));

    /// <summary>The column `label`; in the API a label is always one of <see cref="Labels" />.</summary>
    public string? Note { get; } = row.TextOrNull("label");

    public long? StorageId { get; } = row.NumberOrNull("storage_id");

    /// <summary>Whether the import named the account with no sure payment behind it.</summary>
    public bool StorageGuessed { get; } = row.Flag("storage_guessed");

    public long? MoveId { get; } = row.NumberOrNull("move_id");

    public string? Saving { get; } = row.TextOrNull("saving");

    public long? UnsettledCellId { get; } = row.NumberOrNull("unsettled_cell_id");

    public bool FromSheet { get; } = !row.IsNull("source_cell_id");

    public string? Category { get; } = row.TextOrNull("category");

    public CategoryKind? CategoryKind { get; } = CategoryKinds.ParseOrNull(row.TextOrNull("category_kind"));

    public IReadOnlyList<string> Labels { get; } = row.Texts("labels");

    public bool Counted { get; } = row.Flag("counted");

    public bool CameBack { get; } = row.Flag("came_back");

    public string CreatedAt { get; } = row.Time("created_at");
}
