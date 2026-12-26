namespace MoneyFlow.Server.Periods;

/// <summary>What a category is, as PostgreSQL computes it from the name (`categories.kind`).</summary>
internal enum CategoryKind
{
    Sheet = 0,
    Pot = 1,
    Savings = 2,
    Custom = 3,

    /// <summary>A record with no category.</summary>
    None = 4,
}

/// <summary>A category as a list sorts it.</summary>
internal readonly record struct NamedKind(string? Name, CategoryKind Kind);

/// <summary>The names that work as types, and the order of the categories.</summary>
internal sealed class CategoryKinds : IComparer<NamedKind>
{
    /// <summary>What the name of a new saving starts with; `category_kind` in PostgreSQL reads it.</summary>
    public const string SavingsPrefix = "savings:";

    /// <summary>What the name of a new set-aside list starts with.</summary>
    public const string PotPrefix = "pot:";

    /// <summary>The categories of the sheets, in the order of the workbook.</summary>
    public static readonly IReadOnlyList<string> Sheet =
    [
        "income",
        "carry_over",
        "mandatory",
        "planned",
        "subscriptions",
        "daily",
        "personal",
        "apartment",
        "cash_ledger",
    ];

    /// <summary>
    /// The categories of the sheets in the order of the workbook, then set-aside lists, savings and others by name,
    /// then no category.
    /// </summary>
    public static readonly CategoryKinds Order = new();

    /// <summary>The flags that the import tags a record with; never a label of the user's own.</summary>
    public static readonly IReadOnlyList<string> Flags = ["pot", "savings", "not_counted"];

    private CategoryKinds() { }

    /// <summary>Reads a kind of the database.</summary>
    /// <param name="stored">The text of `categories.kind`, or null for no category.</param>
    /// <returns>The kind.</returns>
    /// <exception cref="ArgumentOutOfRangeException">There is no such kind.</exception>
    public static CategoryKind Parse(string? stored) =>
        stored switch
        {
            null => CategoryKind.None,
            "sheet" => CategoryKind.Sheet,
            "pot" => CategoryKind.Pot,
            "savings" => CategoryKind.Savings,
            "custom" => CategoryKind.Custom,
            _ => throw new ArgumentOutOfRangeException(nameof(stored), stored, "unknown kind of a category"),
        };

    /// <summary>Reads a kind of the database for an answer, where no category is `null`.</summary>
    /// <param name="stored">The text of `categories.kind`, or null.</param>
    /// <returns>The kind, or null.</returns>
    public static CategoryKind? ParseOrNull(string? stored) => stored is null ? null : Parse(stored);

    /// <summary>Tells whether a label is a flag of the import.</summary>
    /// <param name="name">The name of the label, in any case.</param>
    /// <returns>True for a flag.</returns>
    public static bool IsFlag(string name) => Flags.Contains(name, StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Writes SQL that is true for a label that the record list hides: a flag, or the category name that an older
    /// import put on each record of that category.
    /// </summary>
    /// <param name="tagName">The SQL of the label.</param>
    /// <param name="categoryName">The SQL of the category.</param>
    /// <returns>The condition.</returns>
    public static string HiddenTagSql(string tagName, string categoryName) =>
        $$"""
            (lower({{tagName}}) = ANY('{{{string.Join(',', Flags)}}}'::text[])
                       OR ({{tagName}} = {{categoryName}} AND {{tagName}} = ANY('{{{string.Join(
                ',',
                Sheet
            )}}}'::text[])) IS TRUE)
            """;

    /// <inheritdoc />
    public int Compare(NamedKind x, NamedKind y)
    {
        if (x.Kind != y.Kind)
        {
            return x.Kind.CompareTo(y.Kind);
        }

        if (x.Name is null || y.Name is null)
        {
            return 0;
        }

        return x.Kind == CategoryKind.Sheet
            ? SheetPlace(x.Name).CompareTo(SheetPlace(y.Name))
            : string.CompareOrdinal(x.Name, y.Name);
    }

    private static int SheetPlace(string name) =>
        Sheet.Index().Where(sheet => sheet.Item == name).Select(sheet => sheet.Index).DefaultIfEmpty(-1).First();
}
