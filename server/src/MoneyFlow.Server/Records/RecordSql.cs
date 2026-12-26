using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.Records;

/// <summary>The SQL of what a person sees on a row of `records`.</summary>
internal static class RecordSql
{
    /// <summary>The name of the category.</summary>
    public const string CategoryName = """
        (SELECT c.name FROM categories AS c WHERE c.user_id = records.user_id AND c.id = records.category_id)
        """;

    /// <summary>The kind of the category; NULL for a record with none.</summary>
    public const string CategoryKind = """
        (SELECT c.kind FROM categories AS c WHERE c.user_id = records.user_id AND c.id = records.category_id)
        """;

    /// <summary>The name of the saving that paid the record; NULL when none did.</summary>
    public const string SavingName = """
        (SELECT c.name FROM categories AS c WHERE c.user_id = records.user_id AND c.id = records.saving_id)
        """;

    /// <summary>The labels that a person sees, as rows of `t`.</summary>
    public static readonly string VisibleTags = $"""
        record_tags AS rt JOIN tags AS t ON t.user_id = rt.user_id AND t.id = rt.tag_id
          WHERE rt.record_id = records.id AND NOT {CategoryKinds.HiddenTagSql("t.name", CategoryName)}
        """;

    /// <summary>The columns that <see cref="MoneyRecord" /> reads.</summary>
    public static readonly string Columns = $"""
        id, occurred_on, period_start, period_end, amount_minor, currency, direction,
          storage_id, storage_basis IS NOT DISTINCT FROM 'guess' AS storage_guessed,
          move_id, unsettled_cell_id, source_cell_id, counted, came_back, created_at,
          {ShownText.OfRecord} AS label,
          {CategoryName} AS category, {CategoryKind} AS category_kind, {SavingName} AS saving,
          ARRAY(SELECT t.name FROM {VisibleTags} ORDER BY t.name) AS labels
        """;
}
