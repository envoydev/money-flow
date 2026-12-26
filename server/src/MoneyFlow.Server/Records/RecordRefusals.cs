using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Records;

/// <summary>The answers of the record routes that more than one place gives.</summary>
internal static class RecordRefusals
{
    /// <summary>There is no such record, which is also the answer for a record of another user.</summary>
    /// <returns>A 404.</returns>
    public static ApiError Missing() => ApiError.Missing(Reason.RecordMissing, "No such record.");

    /// <summary>A record of a sheet keeps what the sheet says.</summary>
    /// <returns>A 409.</returns>
    public static ApiError SheetRecord() => ApiError.Clash(Reason.SheetRecord, "This record comes from a sheet.");

    /// <summary>A leg of a move cannot change by itself.</summary>
    /// <returns>A 409.</returns>
    public static ApiError MoveLeg() => ApiError.Clash(Reason.MoveLeg, "This record is one side of a move.");

    /// <summary>A record of this direction cannot name an account.</summary>
    /// <returns>A 400.</returns>
    public static ApiError StorageNeedsDirection() =>
        ApiError.Invalid(Reason.StorageNeedsDirection, "Only a spend, an income or a savings move can name a storage.");
}
