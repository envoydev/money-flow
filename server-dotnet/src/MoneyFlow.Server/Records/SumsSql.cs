namespace MoneyFlow.Server.Records;

/// <summary>
/// The SQL of the counted sums by what the money did. A leg of a move is in none, because the other leg takes it back.
/// A spend that a saving paid is in two: as spent, and as taken, which puts its money back into what is left.
/// </summary>
internal static class SumsSql
{
    /// <summary>The columns that the sums read, from `records`.</summary>
    public const string Source = $"""
        currency, direction, counted, move_id, amount_minor, saving_id,
          {RecordSql.CategoryKind} IS NOT DISTINCT FROM 'savings' AS in_savings
        """;

    public static readonly string Income = SumOf("direction = 'income'", "income");

    public static readonly string Spend = SumOf("direction = 'spend'", "spend");

    /// <summary>The columns that <see cref="CurrencySums" /> reads.</summary>
    public static readonly string Columns = string.Join(
        ",\n         ",
        Income,
        Spend,
        SumOf("direction = 'transfer' AND in_savings AND move_id IS NULL AND amount_minor > 0", "saved"),
        SumOf(
            """
            ((direction = 'transfer' AND in_savings AND move_id IS NULL AND amount_minor < 0)
                  OR (direction = 'spend' AND saving_id IS NOT NULL))
            """,
            "taken",
            "CASE WHEN direction = 'spend' THEN amount_minor ELSE -amount_minor END"
        ),
        SumOf("direction = 'transfer' AND NOT in_savings AND move_id IS NULL", "set_aside"),
        SumOf("direction = 'carry_over'", "carried"),
        SumOf("direction = 'planned'", "planned")
    );

    private static string SumOf(string condition, string name, string amount = "amount_minor") =>
        $"COALESCE(sum({amount}) FILTER (WHERE counted AND {condition}), 0)::BIGINT AS {name}";
}
