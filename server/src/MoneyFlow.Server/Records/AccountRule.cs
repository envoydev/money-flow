using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Records;

/// <summary>
/// Who named the account of a record, as `records.storage_basis` spells it. NULL there is the user, when the record
/// was added or paid in the app: the only account that moves its balance.
/// </summary>
internal enum StorageBasis
{
    Bank = 0,
    Guess = 1,
    Chosen = 2,
    Cleared = 3,
}

/// <summary>Where a record comes from and which place paid it, after a change.</summary>
/// <param name="AddedByImport">Whether it is from a sheet or from a bank.</param>
/// <param name="PaidInApp">Whether it is a bill that was paid in the app.</param>
/// <param name="StorageId">Its account.</param>
/// <param name="Saving">The saving that paid it.</param>
internal readonly record struct AccountOwner(bool AddedByImport, bool PaidInApp, long? StorageId, string? Saving);

/// <summary>What a person says about a record; a mark that is null was not named.</summary>
/// <param name="Category">The category.</param>
/// <param name="Labels">The labels.</param>
/// <param name="Counted">Whether it is in the totals.</param>
/// <param name="CameBack">Whether its money came back.</param>
internal sealed record Marks(string? Category, IReadOnlyList<string> Labels, bool? Counted, bool? CameBack)
{
    /// <summary>Tells whether a change leaves every mark as it is.</summary>
    /// <param name="next">The change.</param>
    /// <returns>True when nothing differs but the case of a name.</returns>
    public bool SameAfter(Marks next) =>
        WebText.Lower(Category ?? "") == WebText.Lower(next.Category ?? "")
        && Folded(Labels).SetEquals(Folded(next.Labels))
        && (next.Counted ?? Counted) == Counted
        && (next.CameBack ?? CameBack) == CameBack;

    private static HashSet<string> Folded(IReadOnlyList<string> labels) =>
        labels.Select(WebText.Lower).ToHashSet(StringComparer.Ordinal);
}

/// <summary>Who owns the word about an account after the user changed it.</summary>
internal static class AccountRule
{
    /// <summary>Finds the basis of an account that the user names or clears on a saved record.</summary>
    /// <param name="record">The record after the change.</param>
    /// <returns>The basis, or null where the user's word is the first one.</returns>
    public static StorageBasis? BasisAfterChange(AccountOwner record)
    {
        if (!record.AddedByImport || record.PaidInApp)
        {
            return null;
        }

        if (record.StorageId is not null)
        {
            return StorageBasis.Chosen;
        }

        return record.Saving is null ? StorageBasis.Cleared : null;
    }
}
