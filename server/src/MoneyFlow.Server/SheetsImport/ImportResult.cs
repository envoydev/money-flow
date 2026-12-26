using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>How an import ended.</summary>
internal enum ImportOutcome
{
    /// <summary>There is no such user.</summary>
    NoUser = 0,

    /// <summary>Another user has these sheets.</summary>
    Claimed = 1,

    /// <summary>The rows are loaded; a dry run took them back.</summary>
    Loaded = 2,

    /// <summary>The review refused the rows, so nothing is saved.</summary>
    Refused = 3,
}

/// <summary>What an import did.</summary>
/// <param name="Outcome">How it ended.</param>
/// <param name="Counts">What it loaded; null when it loaded nothing.</param>
internal sealed record ImportResult(ImportOutcome Outcome, ImportCounts? Counts = null);

/// <summary>What an import loaded, kept and lost.</summary>
internal sealed record ImportCounts
{
    public required int Records { get; init; }

    public required int Balances { get; init; }

    public required int Flags { get; init; }

    public required int Categories { get; init; }

    public required int Tags { get; init; }

    public required CellCounts Cells { get; init; }

    public required int TotalsFailing { get; init; }

    public required int ClassificationsKept { get; init; }

    public required int ClassificationsLost { get; init; }

    public required int PaidBillsKept { get; init; }

    public required PaidFromCounts PaidFrom { get; init; }

    public required AccountCounts Accounts { get; init; }

    public required int MarksMoved { get; init; }

    /// <summary>The ids of the records whose mark found no record of the new sheets.</summary>
    public required IReadOnlyList<long> LostMarks { get; init; }

    public required IReadOnlyList<SpentBill> BillsPaidInSheet { get; init; }

    public required IReadOnlyList<DoubledRecord> Doubled { get; init; }

    public required WordedTexts Texts { get; init; }
}

/// <summary>The cells with no record after an import.</summary>
/// <param name="ToSettle">The open ones.</param>
/// <param name="SettledGone">The settled ones that the sheets no longer have.</param>
/// <param name="SettledReopened">The settled ones that are open again, because their place is not clear.</param>
internal sealed record CellCounts(int ToSettle, int SettledGone, int SettledReopened);

/// <summary>A bill that the user paid in the app and that the sheet now has as a spend.</summary>
/// <param name="Was">The id of the bill before the import.</param>
/// <param name="Is">The id of the spend.</param>
internal sealed record SpentBill(long Was, long Is);

/// <summary>The spends of a user by who says what paid them.</summary>
internal sealed record PaidFromCounts(int Bank, int Guess, int Chosen, int Saving, int None);

/// <summary>What an import did to the accounts.</summary>
/// <param name="MatchedByName">The accounts that got a key of the banks because they had its name.</param>
/// <param name="BalancesSet">The balances that the banks gave.</param>
/// <param name="BalancesKept">The balances that a later or typed amount kept.</param>
internal sealed record AccountCounts(int MatchedByName, int BalancesSet, int BalancesKept);
