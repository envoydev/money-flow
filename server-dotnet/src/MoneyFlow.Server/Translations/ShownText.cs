namespace MoneyFlow.Server.Translations;

/// <summary>The text that a person sees for a stored note or balance name.</summary>
internal static class ShownText
{
    /// <summary>The Ukrainian text of the note of a record, or the stored one.</summary>
    public const string OfRecord = """
        coalesce((SELECT x.uk FROM text_translations AS x
                      WHERE x.user_id = records.user_id AND x.original = records.label), records.label)
        """;

    /// <summary>The Ukrainian text of the name of a balance, or the stored one.</summary>
    public const string OfBalance = """
        coalesce((SELECT x.uk FROM text_translations AS x
                      WHERE x.user_id = balances.user_id AND x.original = balances.label), balances.label)
        """;
}
