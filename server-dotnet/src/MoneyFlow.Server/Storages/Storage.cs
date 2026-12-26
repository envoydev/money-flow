namespace MoneyFlow.Server.Storages;

/// <summary>An account, a wallet or a place at home that holds money.</summary>
/// <param name="Id">Its id.</param>
/// <param name="Name">Its name, one per user.</param>
/// <param name="Kind">One of <see cref="StorageKinds.All" />.</param>
/// <param name="Archived">True when it is hidden from the forms.</param>
/// <param name="Balances">What it holds, by currency.</param>
internal sealed record Storage(
    long Id,
    string Name,
    string Kind,
    bool Archived,
    IReadOnlyList<StorageBalance> Balances
);

/// <summary>What an account holds now.</summary>
/// <param name="Currency">The currency.</param>
/// <param name="AmountMinor">The amount in minor units.</param>
/// <param name="AsOf">The day of the amount that it starts from, or null.</param>
/// <param name="FromBank">True when the bank gave that amount.</param>
internal sealed record StorageBalance(string Currency, long AmountMinor, string? AsOf, bool FromBank);

/// <summary>The amount that a new account starts with.</summary>
internal sealed record Opening(string Currency, long AmountMinor);

/// <summary>An account to add.</summary>
internal sealed record NewStorage(string Name, string Kind, IReadOnlyList<Opening> Openings);

/// <summary>What to change of an account; null keeps what is there.</summary>
internal sealed record StorageChange(string? Name, bool? Archived);

/// <summary>The kinds of an account.</summary>
internal static class StorageKinds
{
    public static readonly IReadOnlyList<string> All =
    [
        "wallet",
        "bank_account",
        "vault",
        "home_savings",
        "savings",
        "other",
    ];
}
