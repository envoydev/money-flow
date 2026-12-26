namespace MoneyFlow.Server.Http;

/// <summary>
/// Why a request was refused; sent in snake case as `reason`. The web shows its own text for each, in the user's
/// language, so a new one is added in the web too.
/// </summary>
internal enum Reason
{
    RequestInvalid,
    NotADay,
    CursorInvalid,
    LimitRange,
    YearRange,
    NameBlank,
    NameTooLong,
    NoteTooLong,
    CategoryReserved,
    LabelReserved,
    TooManyLabels,
    StorageNeedsDirection,
    StorageUnknown,
    SavingNeedsSpend,
    SavingUnknown,
    MoveNeedsDifference,
    OpeningDuplicate,
    CurrencyUnknown,
    StoragesFull,
    StorageNameTaken,
    StorageInUse,
    CellSettled,
    CellHasRecord,
    SheetRecord,
    MoveLeg,
    BillNotPlanned,
    CategoryNotSavings,
    CategoryMissing,
    LabelMissing,
    RecordMissing,
    StorageMissing,
    CellMissing,
    CurrentPasswordWrong,
    PasswordTooShort,
    EmailInvalid,
    EmailTaken,
    EmailNotSetUp,
    LinkInvalid,
}
