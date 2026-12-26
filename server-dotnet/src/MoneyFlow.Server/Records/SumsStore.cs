using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Records;

/// <summary>Adds up the records that a filter finds.</summary>
/// <param name="database">The database.</param>
internal sealed class SumsStore(Database database)
{
    private const int MaxLabelLines = 100;

    /// <summary>Sums the records by currency.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="filter">Which records.</param>
    /// <returns>The sums, and the number of all records found, counted or not.</returns>
    public async Task<Summary> SumAsync(long userId, RecordFilter filter)
    {
        var condition = new RecordFilterSql(userId, filter);
        var rows = await database.QueryAsync(
            $"""
            WITH mine AS (SELECT {SumsSql.Source} FROM records WHERE {condition.Where})
            SELECT currency, count(*)::INT AS count,
                {SumsSql.Columns}
              FROM mine
             GROUP BY currency
             ORDER BY currency
            """,
            row => (Count: row.Number("count"), Sums: new CurrencySums(row)),
            condition.Values
        );

        return new Summary(rows.Sum(row => row.Count), [.. rows.Select(row => row.Sums)]);
    }

    /// <summary>Sums the records by label and currency.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="filter">Which records.</param>
    /// <returns>The sums, the largest spend first and the records with no label last.</returns>
    public Task<IReadOnlyList<LabelSums>> SumByLabelAsync(long userId, RecordFilter filter)
    {
        var condition = new RecordFilterSql(userId, filter);

        return database.QueryAsync(
            $"""
            WITH mine AS (
              SELECT {SumsSql.Source}, shown.name AS label
                FROM records
                LEFT JOIN LATERAL (SELECT t.name FROM {RecordSql.VisibleTags}) AS shown ON TRUE
               WHERE {condition.Where}
            )
            SELECT label, currency, count(*)::INT AS count,
                {SumsSql.Columns}
              FROM mine
             GROUP BY label, currency
             ORDER BY label IS NULL, spend DESC, set_aside DESC, label, currency
             LIMIT {MaxLabelLines}
            """,
            row => new LabelSums(row),
            condition.Values
        );
    }
}
