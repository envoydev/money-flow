using System.Text.Json.Serialization;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.Bills;

/// <summary>Where a bill stands on a day.</summary>
internal enum BillStatus
{
    Overdue = 0,
    ToPay = 1,
    SetAside = 2,
    Paid = 3,
}

/// <summary>A record as the list of bills shows it.</summary>
/// <param name="row">A row with <see cref="RecordSql.Columns" /> and the day it was paid.</param>
/// <param name="today">The day of the reader.</param>
internal sealed class Bill(SqlRow row, string today) : MoneyRecord(row)
{
    [JsonPropertyOrder(1)]
    public BillStatus Status { get; } =
        Directions.Parse(row.Text("direction")) switch
        {
            Direction.Transfer => BillStatus.SetAside,
            Direction.Planned => IsBefore(row.DayOrNull("occurred_on") ?? row.Day("period_end"), today)
                ? BillStatus.Overdue
                : BillStatus.ToPay,
            _ => BillStatus.Paid,
        };

    [JsonPropertyOrder(2)]
    public string? PaidOn { get; } = row.DayOrNull("paid_on");

    private static bool IsBefore(string day, string other) => string.CompareOrdinal(day, other) < 0;
}
