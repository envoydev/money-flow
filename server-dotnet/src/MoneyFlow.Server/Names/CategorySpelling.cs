using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Names;

/// <summary>How the name of a category is stored.</summary>
internal static class CategorySpelling
{
    private const string Pot = "pot";

    private static readonly string[] Prefixes = [CategoryKinds.SavingsPrefix, CategoryKinds.PotPrefix];

    /// <summary>Finds the spelling of a category of the sheets.</summary>
    /// <param name="name">The name in any case.</param>
    /// <returns>The spelling, or null for another category.</returns>
    public static string? OfSheet(string name)
    {
        var folded = WebText.Lower(name);

        return CategoryKinds.Sheet.FirstOrDefault(sheet => sheet == folded);
    }

    /// <summary>
    /// Spells a name for the database: one that says its kind keeps the spelling that `category_kind` reads, any other
    /// one stays as it is.
    /// </summary>
    /// <param name="name">The name.</param>
    /// <returns>The stored spelling.</returns>
    public static string Stored(string name)
    {
        var folded = WebText.Lower(name);
        if (folded == Pot)
        {
            return Pot;
        }

        var prefix = Array.Find(Prefixes, known => folded.StartsWith(known, StringComparison.Ordinal));

        return prefix is null ? OfSheet(name) ?? name : $"{prefix}{name[prefix.Length..]}";
    }
}
