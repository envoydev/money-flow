namespace MoneyFlow.Server.SheetsImport;

/// <summary>Something that the user said about a record of a sheet.</summary>
/// <param name="ExtractId">The extraction's id of that record.</param>
internal abstract record UserMark(string ExtractId);

/// <summary>The category, the labels and the two marks that the user gave.</summary>
internal sealed record Classification(
    string ExtractId,
    string? Category,
    string ClassifiedAt,
    bool Counted,
    bool CameBack,
    IReadOnlyList<string> Labels
) : UserMark(ExtractId);

/// <summary>A bill that the user paid in the app.</summary>
internal sealed record PaidBill(string ExtractId, string PaidOn, long? StorageId) : UserMark(ExtractId);

/// <summary>A spend that a saving paid.</summary>
internal sealed record PaidFromSaving(string ExtractId, long SavingId) : UserMark(ExtractId);

/// <summary>The account that the user named, or cleared.</summary>
internal sealed record ChosenAccount(string ExtractId, long? StorageId, string Basis) : UserMark(ExtractId);

/// <summary>Everything that the user said about the records of the sheets.</summary>
internal sealed record UserMarks(
    IReadOnlyList<Classification> Classified,
    IReadOnlyList<PaidBill> Paid,
    IReadOnlyList<PaidFromSaving> FromSaving,
    IReadOnlyList<ChosenAccount> Chosen
)
{
    /// <summary>Reads the marks before the import removes their records.</summary>
    /// <param name="scope">The import.</param>
    /// <returns>The marks.</returns>
    public static async Task<UserMarks> ReadAsync(ImportScope scope) =>
        new(
            await ReadClassifiedAsync(scope),
            await scope.QueryAsync(
                """
                SELECT sc.extract_id, r.paid_on, r.storage_id
                  FROM records AS r
                  JOIN source_cells AS sc ON sc.id = r.source_cell_id
                 WHERE r.user_id = $1 AND r.paid_on IS NOT NULL
                """,
                row => new PaidBill(row.Text("extract_id"), row.Day("paid_on"), row.NumberOrNull("storage_id"))
            ),
            await scope.QueryAsync(
                """
                SELECT sc.extract_id, r.saving_id
                  FROM records AS r
                  JOIN source_cells AS sc ON sc.id = r.source_cell_id
                 WHERE r.user_id = $1 AND r.saving_id IS NOT NULL
                """,
                row => new PaidFromSaving(row.Text("extract_id"), row.Number("saving_id"))
            ),
            await ReadChosenAsync(scope)
        );

    /// <summary>Gives the marks to the records that the new sheets have for them.</summary>
    /// <param name="targets">The new extract id by the old one.</param>
    /// <returns>The marks whose record was found again.</returns>
    public UserMarks At(IReadOnlyDictionary<string, string> targets) =>
        new(Moved(Classified, targets), Moved(Paid, targets), Moved(FromSaving, targets), Moved(Chosen, targets));

    private static IReadOnlyList<T> Moved<T>(IReadOnlyList<T> marks, IReadOnlyDictionary<string, string> targets)
        where T : UserMark =>
        [
            .. marks
                .Where(mark => targets.ContainsKey(mark.ExtractId))
                .Select(mark => (T)((UserMark)mark with { ExtractId = targets[mark.ExtractId] })),
        ];

    private static Task<IReadOnlyList<Classification>> ReadClassifiedAsync(ImportScope scope) =>
        scope.QueryAsync(
            """
            SELECT sc.extract_id, c.name AS category, r.user_classified_at::TEXT AS classified_at,
                   r.counted, r.came_back,
                   ARRAY(SELECT t.name FROM record_tags AS rt
                           JOIN tags AS t ON t.user_id = rt.user_id AND t.id = rt.tag_id
                          WHERE rt.record_id = r.id ORDER BY t.name) AS labels
              FROM records AS r
              JOIN source_cells AS sc ON sc.id = r.source_cell_id
              LEFT JOIN categories AS c ON c.user_id = r.user_id AND c.id = r.category_id
             WHERE r.user_id = $1 AND r.user_classified_at IS NOT NULL
            """,
            row => new Classification(
                row.Text("extract_id"),
                row.TextOrNull("category"),
                row.Text("classified_at"),
                row.Flag("counted"),
                row.Flag("came_back"),
                row.Texts("labels")
            )
        );

    private static Task<IReadOnlyList<ChosenAccount>> ReadChosenAsync(ImportScope scope) =>
        scope.QueryAsync(
            """
            SELECT sc.extract_id, r.storage_id, r.storage_basis
              FROM records AS r
              JOIN source_cells AS sc ON sc.id = r.source_cell_id
             WHERE r.user_id = $1 AND r.storage_basis IN ('chosen', 'cleared')
            """,
            row => new ChosenAccount(row.Text("extract_id"), row.NumberOrNull("storage_id"), row.Text("storage_basis"))
        );
}
