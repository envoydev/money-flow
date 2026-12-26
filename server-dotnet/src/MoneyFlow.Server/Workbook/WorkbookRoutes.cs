using System.Globalization;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Workbook;

/// <summary>What the import could not settle by itself.</summary>
/// <param name="log">The log.</param>
/// <param name="cells">The unsettled cells.</param>
/// <param name="files">The files of the sheets.</param>
internal sealed class WorkbookRoutes(ILogger<WorkbookRoutes> log, CellStore cells, FileCheckStore files) : IRoutes
{
    private const string CellPath = "/api/unsettled/{id}";
    private const int PageSize = 50;

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead("/api/periods/{start}/check", CheckAsync);
        routes.MapRead("/api/unsettled", ListAsync);
        routes.MapRead(CellPath, ShowAsync);
        routes.MapPatch(CellPath, DismissAsync);
    }

    private async Task<IResult> CheckAsync(SignedIn who, PathDay start) =>
        ApiAnswer.Ok(await files.CheckAsync(who.UserId, start.Value));

    private async Task<IResult> ListAsync(SignedIn who, RequestInput input)
    {
        var query = input.Query.Only("status", "cursor");
        var status = query.Text("status", text => CellStore.FindStatus(text) is not null) ?? "open";
        var cursor = query.Text("cursor", RowId.Fits);
        var found = await cells.ListAsync(
            who.UserId,
            CellStore.FindStatus(status) ?? CellStatus.Open,
            cursor is null ? null : long.Parse(cursor, CultureInfo.InvariantCulture),
            PageSize + 1
        );
        var next = found.Count > PageSize ? found[PageSize - 1].Id.ToString(CultureInfo.InvariantCulture) : null;

        return ApiAnswer.Ok(new Page([.. found.Take(PageSize)], next));
    }

    private async Task<IResult> ShowAsync(SignedIn who, RowId row) =>
        ApiAnswer.Ok(await cells.FindAsync(who.UserId, row.Value) ?? throw NoSuchCell());

    private async Task<IResult> DismissAsync(SignedIn who, RowId row, RequestInput input)
    {
        var dismissed = input.Fields("dismissed").Flag("dismissed");
        var cell = await cells.SetDismissedAsync(who.UserId, row.Value, dismissed) ?? throw NoSuchCell();
        log.Info("cell dismissed", ("userId", who.UserId), ("cellId", row.Value), ("dismissed", dismissed));

        return ApiAnswer.Ok(cell);
    }

    private static ApiError NoSuchCell() => ApiError.Missing(Reason.CellMissing, "No such sheet cell.");

    private sealed record Page(IReadOnlyList<UnsettledCell> Items, string? NextCursor);
}
