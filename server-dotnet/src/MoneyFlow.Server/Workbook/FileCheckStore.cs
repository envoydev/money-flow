using System.Text.Json;
using System.Text.Json.Serialization;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Workbook;

/// <summary>A total of a sheet that does not add up. The names are those of the JSON that PostgreSQL builds.</summary>
internal sealed record FailingTotal(
    string Sheet,
    string Cell,
    string? Cached,
    string? Expected,
    string? Difference,
    long LeftOut,
    string Reason
);

/// <summary>How many totals of a file add up.</summary>
internal sealed record TotalCounts(long Pass, long Fail, long Unverifiable);

/// <summary>What is known about one file of the sheets.</summary>
internal sealed record FileCheck(
    string File,
    TotalCounts Totals,
    IReadOnlyList<FailingTotal> Failing,
    long OpenCells,
    long MovedLate
);

/// <summary>The files of a period, and how many of its records were changed or added in the app.</summary>
internal sealed record PeriodCheck(IReadOnlyList<FileCheck> Files, long ChangedInApp);

/// <summary>Compares the sheets of a period with their own totals.</summary>
/// <param name="database">The database.</param>
internal sealed class FileCheckStore(Database database)
{
    /// <summary>A file belongs to the period most of its records share; its other records were moved late.</summary>
    private const string Files = """
        WITH file_periods AS (
          SELECT f.path, r.period_start, count(*) AS records
            FROM records AS r
            JOIN source_cells AS sc ON sc.id = r.source_cell_id
            JOIN source_files AS f ON f.id = sc.source_file_id
           WHERE r.user_id = $1
           GROUP BY f.path, r.period_start
        ),
        home AS (
          SELECT DISTINCT ON (path) path, period_start, sum(records) OVER (PARTITION BY path) - records AS moved_late
            FROM file_periods
           ORDER BY path, records DESC, period_start
        )
        SELECT h.path, h.moved_late::INT AS moved_late,
               count(t.id) FILTER (WHERE t.status = 'pass')::INT AS pass,
               count(t.id) FILTER (WHERE t.status = 'fail')::INT AS fail,
               count(t.id) FILTER (WHERE t.status = 'unverifiable')::INT AS unverifiable,
               (SELECT count(*)::INT FROM unsettled_cells AS u
                 WHERE u.user_id = $1 AND u.file = h.path AND u.dismissed_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM records AS r WHERE r.unsettled_cell_id = u.id)) AS open_cells,
               COALESCE(json_agg(json_build_object('sheet', t.sheet, 'cell', t.cell, 'cached', t.cached,
                          'expected', t.expected, 'difference', t.difference, 'left_out', t.left_out,
                          'reason', t.reason) ORDER BY t.sheet, t.cell) FILTER (WHERE t.status = 'fail'),
                        '[]')::text AS failing
          FROM home AS h
          LEFT JOIN sheet_totals AS t ON t.user_id = $1 AND t.file = h.path
         WHERE h.period_start = $2::date
         GROUP BY h.path, h.moved_late
         ORDER BY h.path
        """;

    private static readonly JsonSerializerOptions SnakeCase = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
    };

    /// <summary>Takes the folders off a path, which can name a person.</summary>
    /// <param name="path">The path in the folder of the sheets.</param>
    /// <returns>The name of the file.</returns>
    public static string BaseName(string path) => path[(path.LastIndexOf('/') + 1)..];

    /// <summary>Checks the files of a period.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="start">The first day of the period.</param>
    /// <returns>The files, by path.</returns>
    public async Task<PeriodCheck> CheckAsync(long userId, string start)
    {
        var files = await database.QueryAsync(Files, ReadFile, userId, start);
        var changed = await database.QueryAsync(
            """
            SELECT count(*)::INT AS count FROM records
             WHERE user_id = $1 AND period_start = $2::date
               AND (source_cell_id IS NULL OR user_classified_at IS NOT NULL OR paid_on IS NOT NULL)
            """,
            row => row.Number("count"),
            userId,
            start
        );

        return new PeriodCheck(files, changed[0]);
    }

    private static FileCheck ReadFile(SqlRow row) =>
        new(
            BaseName(row.Text("path")),
            new TotalCounts(row.Number("pass"), row.Number("fail"), row.Number("unverifiable")),
            JsonSerializer.Deserialize<IReadOnlyList<FailingTotal>>(row.Text("failing"), SnakeCase) ?? [],
            row.Number("open_cells"),
            row.Number("moved_late")
        );
}
