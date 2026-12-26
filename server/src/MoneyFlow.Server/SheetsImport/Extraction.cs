using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Everything that `tools.sheets` took out of the workbooks.</summary>
/// <param name="Records">The records.</param>
/// <param name="Balances">The balances that the sheets show.</param>
/// <param name="Flags">The doubts about a record.</param>
/// <param name="Skipped">The cells that gave no record.</param>
/// <param name="Files">The workbooks.</param>
/// <param name="Mismatches">The workbooks with a total that does not add up.</param>
/// <param name="Totals">The totals of the sheets.</param>
/// <param name="PaidFrom">What paid the spends, or null when the banks were never compared with the sheets.</param>
internal sealed record Extraction(
    IReadOnlyList<ExtractedRecord> Records,
    IReadOnlyList<ExtractedBalance> Balances,
    IReadOnlyList<RecordFlag> Flags,
    IReadOnlyList<SkippedCell> Skipped,
    IReadOnlyList<SourceFile> Files,
    IReadOnlyList<TotalMismatch> Mismatches,
    IReadOnlyList<SheetTotal> Totals,
    PaidFrom? PaidFrom
);

/// <summary>Where a value stands in the workbooks.</summary>
/// <param name="File">The path of the workbook.</param>
/// <param name="Sheet">The sheet.</param>
/// <param name="Range">The cells.</param>
/// <param name="Item">The item of a many-item cell, from 0.</param>
internal sealed record SourceRef(string File, string Sheet, string Range, long Item);

/// <summary>A record of a sheet. Its amount is the text that the sheet holds.</summary>
internal sealed record ExtractedRecord(
    string Id,
    string? Date,
    string PeriodStart,
    string PeriodEnd,
    string Amount,
    string Currency,
    Direction Direction,
    string? Label,
    string Category,
    IReadOnlyList<string> Tags,
    SourceRef Source
);

/// <summary>A balance that a sheet shows.</summary>
internal sealed record ExtractedBalance(
    string Id,
    string PeriodStart,
    string PeriodEnd,
    string Amount,
    string Currency,
    string Kind,
    string? Label,
    SourceRef Source
);

/// <summary>A doubt about a record.</summary>
/// <param name="RecordId">The extraction's id of the record.</param>
/// <param name="Flag">The doubt.</param>
internal sealed record RecordFlag(string RecordId, string Flag);

/// <summary>A cell that gave no record.</summary>
/// <param name="File">The path of the workbook.</param>
/// <param name="Sheet">The sheet.</param>
/// <param name="Range">The cells.</param>
/// <param name="Seen">What kind of cell it is.</param>
/// <param name="Question">What is not clear about it.</param>
internal sealed record SkippedCell(string File, string Sheet, string Range, string Seen, string Question);

/// <summary>A total of a sheet and how it compares with the records.</summary>
internal sealed record SheetTotal(
    string File,
    string Sheet,
    string Cell,
    string Status,
    string? Cached,
    string? Expected,
    string? Difference,
    long LeftOut,
    string Reason
);

/// <summary>A workbook.</summary>
/// <param name="Path">Its path.</param>
/// <param name="Sha256">Its checksum.</param>
/// <param name="LayoutGroup">The group of workbooks with its layout.</param>
internal sealed record SourceFile(string Path, string Sha256, string LayoutGroup);

/// <summary>A workbook with totals that do not add up.</summary>
/// <param name="File">Its path.</param>
/// <param name="Failing">The cells of those totals.</param>
internal sealed record TotalMismatch(string File, IReadOnlyList<string> Failing);

/// <summary>What `tools.bank.compare` found out about the accounts that paid the spends.</summary>
/// <param name="Accounts">The accounts of the banks and the wallet.</param>
/// <param name="Spends">One for each spend of the extraction.</param>
/// <param name="BankRows">The payments that the app may hold as records.</param>
internal sealed record PaidFrom(
    IReadOnlyList<BankAccount> Accounts,
    IReadOnlyList<PaidSpend> Spends,
    IReadOnlyList<PaidBankRow> BankRows
);

/// <summary>An account of a bank, or the wallet.</summary>
internal sealed record BankAccount(string Key, string Name, string Kind, bool Closed, BankBalance? Balance);

/// <summary>The user's own money on an account at the end of a day; below 0 for a debt.</summary>
internal sealed record BankBalance(string Currency, long AmountMinor, string AsOf);

/// <summary>The account that paid a spend.</summary>
/// <param name="RecordId">The extraction's id of the spend.</param>
/// <param name="Account">The key of the account, or null when no one knows.</param>
/// <param name="Basis">Who says so: the bank, or a guess.</param>
internal sealed record PaidSpend(string RecordId, string? Account, string? Basis);

/// <summary>The account of a payment that the app may hold.</summary>
internal sealed record PaidBankRow(string BankRef, string Account, string Basis);

/// <summary>An extraction that is refused.</summary>
/// <param name="message">The place and the rule, never what a file holds.</param>
internal sealed class ExtractionError(string message) : Exception(message);
