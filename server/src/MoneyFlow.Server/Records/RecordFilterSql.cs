using MoneyFlow.Server.Translations;

namespace MoneyFlow.Server.Records;

/// <summary>The condition of a filter. Every value is a bound parameter, and `$1` is always the user.</summary>
internal sealed class RecordFilterSql
{
    private readonly List<object?> _values = [];
    private readonly List<string> _conditions = [];

    /// <summary>Writes the condition.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="filter">What to look for.</param>
    public RecordFilterSql(long userId, RecordFilter filter)
    {
        Require($"records.user_id = {Bind(userId)}");
        AddPeriod(filter);
        AddNames(filter);
        AddMoney(filter);
        AddMarks(filter);
        AddText(filter);
    }

    public string Where => string.Join("\n        AND ", _conditions);

    public object?[] Values => [.. _values];

    /// <summary>Adds a value to the statement.</summary>
    /// <param name="value">The value.</param>
    /// <returns>Its place, such as `$2`.</returns>
    public string Bind(object? value)
    {
        _values.Add(value);

        return $"${_values.Count}";
    }

    private void Require(string condition) => _conditions.Add(condition);

    private void AddPeriod(RecordFilter filter)
    {
        if (filter.Period is not null)
        {
            Require($"period_start = {Bind(filter.Period)}::date");
        }

        if (filter.Year is not null)
        {
            var year = Bind(filter.Year);
            Require(
                $"period_start >= make_date({year}::int, 1, 1) AND period_start < make_date({year}::int + 1, 1, 1)"
            );
        }
    }

    private void AddNames(RecordFilter filter)
    {
        if (filter.Category is { } category)
        {
            Require(
                category.Value is null
                    ? "category_id IS NULL"
                    : $"""
                    (SELECT c.id FROM categories AS c
                          WHERE c.user_id = $1 AND lower(c.name) = lower({Bind(
                        category.Value
                    )}::text)) IN (category_id, saving_id)
                    """
            );
        }

        if (filter.Label is { } label)
        {
            Require(
                label.Value is null
                    ? $"NOT EXISTS (SELECT 1 FROM {RecordSql.VisibleTags})"
                    : $"EXISTS (SELECT 1 FROM {RecordSql.VisibleTags} AND lower(t.name) = lower({Bind(label.Value)}::text))"
            );
        }
    }

    private void AddMoney(RecordFilter filter)
    {
        if (filter.Account is not null)
        {
            Require($"storage_id = {Bind(filter.Account)}");
        }

        if (filter.Flow is { } flow)
        {
            var same = flow == Flow.Withdraw ? "=" : "<>";
            Require($"(direction IN ('spend', 'planned')) {same} (amount_minor > 0)");
        }
    }

    private void AddMarks(RecordFilter filter)
    {
        if (filter.Counted is not null)
        {
            Require($"counted = {Bind(filter.Counted)}");
        }

        if (filter.CameBack is not null)
        {
            Require($"came_back = {Bind(filter.CameBack)}");
        }

        if (filter.Planned is { } planned)
        {
            Require($"direction {(planned ? "=" : "<>")} 'planned'");
        }
    }

    private void AddText(RecordFilter filter)
    {
        if (filter.Text is null)
        {
            return;
        }

        var pattern = Bind(LikePattern(filter.Text));
        var names = Bind(filter.TextCategories);
        Require(
            $"""
            (label ILIKE {pattern}
                  OR {ShownText.OfRecord} ILIKE {pattern}
                  OR EXISTS (SELECT 1 FROM {RecordSql.VisibleTags} AND (t.name ILIKE {pattern} OR t.name_uk ILIKE {pattern}))
                  OR category_id IN (SELECT c.id FROM categories AS c
                                      WHERE c.user_id = $1
                                        AND (c.name_uk ILIKE {pattern}
                                          OR lower(c.name) IN (SELECT lower(n) FROM unnest({names}::text[]) AS n))))
            """
        );
    }

    private static string LikePattern(string text) =>
        $"%{text.Replace(@"\", @"\\", StringComparison.Ordinal)
            .Replace("%", @"\%", StringComparison.Ordinal)
            .Replace("_", @"\_", StringComparison.Ordinal)}%";
}
