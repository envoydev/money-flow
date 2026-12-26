using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>The records of the sheets, as the import saved them.</summary>
internal sealed class ImportedRecords
{
    private readonly IReadOnlyDictionary<string, long> _ids;

    private ImportedRecords(IReadOnlyDictionary<string, long> ids, int categories, int tags)
    {
        _ids = ids;
        Categories = categories;
        Tags = tags;
    }

    public int Count => _ids.Count;

    public int Categories { get; }

    public int Tags { get; }

    /// <summary>Finds the record of an extraction's id.</summary>
    /// <param name="extractId">That id.</param>
    /// <returns>The id of the record.</returns>
    public long IdOf(string extractId) => Tracked.Find(_ids, extractId, "a record");

    /// <summary>Saves the records of an extraction with their categories and labels.</summary>
    /// <param name="scope">The import.</param>
    /// <param name="records">The records with their amounts.</param>
    /// <param name="cells">Their cells.</param>
    /// <returns>The saved records.</returns>
    public static async Task<ImportedRecords> SaveAsync(
        ImportScope scope,
        IReadOnlyList<(ExtractedRecord Record, long AmountMinor)> records,
        SourceCells cells
    )
    {
        var (session, userId) = scope;
        var extracted = records.Select(one => one.Record).ToList();
        var categories = await NameStore.Categories.EnsureAsync(session, userId, extracted.Select(one => one.Category));
        await SheetMarks.RespellAsync(scope, extracted);
        var tags = await NameStore.Labels.EnsureAsync(session, userId, extracted.SelectMany(one => one.Tags));
        var ids = await InsertAsync(
            scope,
            [
                .. records.Select(one => new NewRow(
                    one.Record,
                    one.AmountMinor,
                    Tracked.Find(cells.ByExtractId, one.Record.Id, "a record cell"),
                    Tracked.Find(categories, WebText.Lower(one.Record.Category), "a category")
                )),
            ]
        );
        var saved = new ImportedRecords(ids, categories.Count, tags.Count);
        await saved.TagAsync(scope, extracted, tags);

        return saved;
    }

    private static async Task<IReadOnlyDictionary<string, long>> InsertAsync(
        ImportScope scope,
        IReadOnlyList<NewRow> rows
    )
    {
        var saved = await scope.QueryAsync(
            """
            INSERT INTO records (user_id, source_cell_id, occurred_on, period_start, period_end,
                                 amount_minor, currency, direction, label, category_id, counted, saving_id)
            SELECT $1, s.*, CASE WHEN s.direction = 'spend' AND c.kind = 'savings' THEN c.id END
              FROM unnest($2::bigint[], $3::date[], $4::date[], $5::date[], $6::bigint[], $7::text[],
                          $8::text[], $9::text[], $10::bigint[], $11::boolean[])
                     AS s (source_cell_id, occurred_on, period_start, period_end, amount_minor, currency,
                           direction, label, category_id, counted)
              JOIN categories AS c ON c.user_id = $1 AND c.id = s.category_id
            RETURNING id, source_cell_id
            """,
            row => (Id: row.Number("id"), CellId: row.Number("source_cell_id")),
            rows.Select(row => row.CellId),
            rows.Select(row => row.Record.Date),
            rows.Select(row => row.Record.PeriodStart),
            rows.Select(row => row.Record.PeriodEnd),
            rows.Select(row => row.AmountMinor),
            rows.Select(row => row.Record.Currency),
            rows.Select(row => ApiJson.Name(row.Record.Direction)),
            rows.Select(row => row.Record.Label),
            rows.Select(row => row.CategoryId),
            rows.Select(row => CountedInSheet(row.Record))
        );
        var extractIds = rows.ToDictionary(row => row.CellId, row => row.Record.Id);

        return saved.ToDictionary(row => extractIds[row.CellId], row => row.Id, StringComparer.Ordinal);
    }

    /// <summary>Tells whether a record of a sheet counts in the totals.</summary>
    /// <param name="record">The record.</param>
    /// <returns>False when the sheet leaves it out.</returns>
    public static bool CountedInSheet(ExtractedRecord record) =>
        !record.Tags.Any(tag => WebText.Lower(tag) == "not_counted");

    private Task<int> TagAsync(
        ImportScope scope,
        IReadOnlyList<ExtractedRecord> records,
        IReadOnlyDictionary<string, long> tags
    )
    {
        var links = records
            .SelectMany(record => record.Tags.Select(WebText.Lower).Distinct().Select(tag => (record.Id, Tag: tag)))
            .ToList();

        return scope.ExecuteAsync(
            """
            INSERT INTO record_tags (user_id, record_id, tag_id)
            SELECT $1, * FROM unnest($2::bigint[], $3::bigint[])
            """,
            links.Select(link => IdOf(link.Id)),
            links.Select(link => Tracked.Find(tags, link.Tag, "a tag"))
        );
    }

    private sealed record NewRow(ExtractedRecord Record, long AmountMinor, long CellId, long CategoryId);
}
