using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Workbook;

/// <summary>Works on the unsettled cells of an invented sheet.</summary>
public abstract class WorkbookTest(TestDatabase test) : TwoUsersTest(test)
{
    /// <summary>The path that <see cref="RecordSeed" /> gives an imported record.</summary>
    protected const string File = "ZZ-2026/ZZ-sheet.xlsx";

    private protected static readonly RecordSeed Record = new("2026-11-20", 100);

    private protected Task<long> AddCellAsync(TestUser owner, string place) =>
        InsertAsync(
            """
            INSERT INTO unsettled_cells (user_id, file, sheet, cell_range, seen, question, period_start, period_end)
            VALUES ($1, $2, 'ZZ-sheet', $3, 'ZZ-seen', 'ZZ-question', '2026-11-16', '2026-12-15') RETURNING id
            """,
            owner.Id,
            File,
            place
        );

    private protected Task<int> AddTotalAsync(TestUser owner, string cell, string status, string difference) =>
        Test.Database.ExecuteAsync(
            """
            INSERT INTO sheet_totals (user_id, file, sheet, cell, status, cached, expected, difference, left_out, reason)
            VALUES ($1, $2, 'ZZ-sheet', $3, $4, '100', '105', $5, 0, '')
            """,
            owner.Id,
            File,
            cell,
            status,
            difference
        );

    private protected Task<TestAnswer> DismissAsync(long id, bool dismissed) =>
        AsAlice.SendAsync("PATCH", $"/api/unsettled/{id}", new { dismissed });
}
