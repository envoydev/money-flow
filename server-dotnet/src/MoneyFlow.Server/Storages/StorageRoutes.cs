using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using Npgsql;

namespace MoneyFlow.Server.Storages;

/// <summary>The accounts of the user.</summary>
/// <param name="log">The log.</param>
/// <param name="storages">The accounts.</param>
internal sealed class StorageRoutes(ILogger<StorageRoutes> log, StorageStore storages) : IRoutes
{
    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead("/api/storages", ListAsync);
        routes.MapPost("/api/storages", CreateAsync);
        routes.MapPatch("/api/storages/{id}", UpdateAsync);
        routes.MapDelete("/api/storages/{id}", DeleteAsync);
    }

    private async Task<IResult> ListAsync(SignedIn who, RequestInput input) =>
        ApiAnswer.Ok(new Page(await storages.ListAsync(who.UserId, StorageRequests.Today(input.Query))));

    private async Task<IResult> CreateAsync(SignedIn who, RequestInput input)
    {
        var created = await TryCreateAsync(who.UserId, StorageRequests.New(input));
        if (created is null)
        {
            throw ApiError.OverLimit(
                Reason.StoragesFull,
                $"You can keep at most {StorageStore.Max} storages.",
                StorageStore.Max
            );
        }

        log.Info("storage created", ("userId", who.UserId), ("storageId", created.Id));

        return ApiAnswer.Created(created);
    }

    private async Task<Storage?> TryCreateAsync(long userId, NewStorage input)
    {
        try
        {
            return await storages.CreateAsync(userId, input);
        }
        catch (PostgresException error) when (error.IsNotUnique())
        {
            throw NameTaken(error);
        }
        catch (PostgresException error) when (error.IsUnknownReference())
        {
            throw ApiError.Invalid(Reason.CurrencyUnknown, "Unknown currency.", error);
        }
    }

    private async Task<IResult> UpdateAsync(SignedIn who, RowId row, RequestInput input)
    {
        var change = StorageRequests.Change(input);
        if (!await TryUpdateAsync(who.UserId, row.Value, change))
        {
            throw NoSuchStorage();
        }

        (string, object?)[] archived = change.Archived is { } flag ? [("archived", flag)] : [];
        log.Info(
            "storage updated",
            [("userId", who.UserId), ("storageId", row.Value), ("renamed", change.Name is not null), .. archived]
        );

        return ApiAnswer.NoContent();
    }

    private async Task<bool> TryUpdateAsync(long userId, long id, StorageChange change)
    {
        try
        {
            return await storages.UpdateAsync(userId, id, change);
        }
        catch (PostgresException error) when (error.IsNotUnique())
        {
            throw NameTaken(error);
        }
    }

    private async Task<IResult> DeleteAsync(SignedIn who, RowId row)
    {
        if (!await TryDeleteAsync(who.UserId, row.Value))
        {
            throw NoSuchStorage();
        }

        log.Info("storage deleted", ("userId", who.UserId), ("storageId", row.Value));

        return ApiAnswer.NoContent();
    }

    private async Task<bool> TryDeleteAsync(long userId, long id)
    {
        try
        {
            return await storages.DeleteAsync(userId, id);
        }
        catch (PostgresException error) when (error.IsStillUsed())
        {
            log.Info("storage delete refused", ("userId", userId), ("storageId", id));

            throw ApiError.Clash(Reason.StorageInUse, "Records still use this storage. Delete them first.", error);
        }
    }

    private static ApiError NameTaken(PostgresException error) =>
        ApiError.Clash(Reason.StorageNameTaken, "A storage with this name already exists.", error);

    private static ApiError NoSuchStorage() => ApiError.Missing(Reason.StorageMissing, "No such storage.");

    private sealed record Page(IReadOnlyList<Storage> Items);
}
