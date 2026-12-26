using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>A record of a sheet, as one import loads it.</summary>
internal sealed record SheetRecord(
    string ExtractId,
    string File,
    string Sheet,
    string Range,
    string? Day,
    string PeriodStart,
    string PeriodEnd,
    long AmountMinor,
    string Currency,
    string? Text,
    Direction Direction
);

/// <summary>A record that the user marked: classified, paid, or given an account or a saving.</summary>
/// <param name="RecordId">Its id.</param>
/// <param name="Row">What the sheet said; `planned` for a bill that the user paid in the app.</param>
internal sealed record MarkedRecord(long RecordId, SheetRecord Row);

/// <summary>A cell that gave no record.</summary>
/// <param name="File">The path of the workbook.</param>
/// <param name="Sheet">The sheet.</param>
/// <param name="Range">The cells.</param>
/// <param name="Seen">The kind of the cell; many cells of a sheet share one.</param>
internal sealed record UnreadCell(string File, string Sheet, string Range, string? Seen);

/// <summary>An unread cell that the database holds.</summary>
/// <param name="Id">Its id.</param>
/// <param name="Cell">The cell.</param>
/// <param name="Settled">Whether the user dismissed it or added a record for it.</param>
internal sealed record StoredCell(long Id, UnreadCell Cell, bool Settled = false);

/// <summary>A record that the user added for an unread cell.</summary>
internal sealed record CellRecord(long RecordId, UnreadCell Cell, long AmountMinor, string Currency);

/// <summary>A record that `bank:add` made from a payment in the bank.</summary>
internal sealed record BankRecord(long RecordId, string Day, long AmountMinor, string Currency, Direction Direction);

/// <summary>A record that may be counted twice.</summary>
/// <param name="RecordId">The record of the app.</param>
/// <param name="Range">The cells of the sheet record that may be the same purchase.</param>
internal sealed record DoubledRecord(long RecordId, string Range);
