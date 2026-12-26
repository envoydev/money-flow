using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using Npgsql;

namespace MoneyFlow.Server.Records;

/// <summary>The records of the user: the list, the sums, and one record.</summary>
/// <param name="log">The log.</param>
/// <param name="records">The records.</param>
/// <param name="changes">The changes of a record.</param>
/// <param name="sums">The sums.</param>
internal sealed class RecordRoutes(
    ILogger<RecordRoutes> log,
    RecordStore records,
    RecordChanges changes,
    SumsStore sums
) : IRoutes
{
    private const string Path = "/api/records";
    private const string OnePath = "/api/records/{id}";

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead(Path, ListAsync);
        routes.MapRead("/api/records/summary", SumAsync);
        routes.MapRead("/api/records/labels", SumByLabelAsync);
        routes.MapPost(Path, CreateAsync);
        routes.MapRead(OnePath, FindAsync);
        routes.MapPatch(OnePath, ChangeAsync);
        routes.MapDelete(OnePath, DeleteAsync);
    }

    private async Task<IResult> ListAsync(SignedIn who, RequestInput input)
    {
        var query = RecordQueries.List(input.Query);
        var rows = await records.ListAsync(who.UserId, query);
        var items = rows.Take(query.Limit).ToList();
        var next = rows.Count > query.Limit ? RecordCursor.Encode(items[^1]) : null;

        return ApiAnswer.Ok(new Page(items, next));
    }

    private async Task<IResult> SumAsync(SignedIn who, RequestInput input) =>
        ApiAnswer.Ok(await sums.SumAsync(who.UserId, RecordQueries.Filter(input.Query)));

    private async Task<IResult> SumByLabelAsync(SignedIn who, RequestInput input) =>
        ApiAnswer.Ok(new Lines(await sums.SumByLabelAsync(who.UserId, RecordQueries.Filter(input.Query))));

    private async Task<IResult> CreateAsync(SignedIn who, RequestInput input)
    {
        var asked = RecordRequests.New(input);
        var record = await WithReferencesAsync(() => records.CreateAsync(who.UserId, asked));
        (string, object?)[] storage = asked.StorageId is { } storageId ? [("storageId", storageId)] : [];
        log.Info("record created", [("userId", who.UserId), ("recordId", record.Id), .. storage]);
        if (asked.UnsettledCellId is { } cellId)
        {
            log.Info("cell recorded", ("userId", who.UserId), ("recordId", record.Id), ("unsettledCellId", cellId));
        }

        return ApiAnswer.Created(record);
    }

    private async Task<IResult> FindAsync(SignedIn who, RowId row) =>
        ApiAnswer.Ok(await records.FindAsync(who.UserId, row.Value) ?? throw RecordRefusals.Missing());

    private async Task<IResult> ChangeAsync(SignedIn who, RowId row, RequestInput input)
    {
        var change = RecordRequests.Change(input);
        var record = await WithReferencesAsync(() => changes.ChangeAsync(who.UserId, row.Value, change));
        log.Info(
            change.Correction is null ? "record classified" : "record corrected",
            ("userId", who.UserId),
            ("recordId", row.Value)
        );

        return ApiAnswer.Ok(record);
    }

    private async Task<IResult> DeleteAsync(SignedIn who, RowId row)
    {
        var moveId = await records.DeleteAsync(who.UserId, row.Value);
        (string, object?)[] move = moveId is { } id ? [("moveId", id)] : [];
        log.Info("record deleted", [("userId", who.UserId), ("recordId", row.Value), .. move]);

        return ApiAnswer.NoContent();
    }

    private static async Task<T> WithReferencesAsync<T>(Func<Task<T>> write)
    {
        try
        {
            return await write();
        }
        catch (PostgresException error) when (error.IsUnknownStorage())
        {
            throw ApiError.Invalid(Reason.StorageUnknown, "Unknown storage.", error);
        }
        catch (PostgresException error) when (error.IsUnknownReference())
        {
            throw ApiError.Invalid(Reason.CurrencyUnknown, "Unknown currency.", error);
        }
    }

    private sealed record Page(IReadOnlyList<MoneyRecord> Items, string? NextCursor);

    private sealed record Lines(IReadOnlyList<LabelSums> Items);
}
