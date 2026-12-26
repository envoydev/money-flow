using System.Text.Json;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using Npgsql;

namespace MoneyFlow.Server.Moves;

/// <summary>Moves money between accounts.</summary>
/// <param name="log">The log.</param>
/// <param name="moves">The moves.</param>
internal sealed class MoveRoutes(ILogger<MoveRoutes> log, MoveStore moves) : IRoutes
{
    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes) => routes.MapPost("/api/moves", CreateAsync);

    private async Task<IResult> CreateAsync(SignedIn who, RequestInput input)
    {
        var asked = Read(input);
        var move = await TryCreateAsync(who.UserId, asked);
        log.Info(
            "move created",
            ("userId", who.UserId),
            ("moveId", move.Id),
            ("fromStorageId", asked.From.StorageId),
            ("toStorageId", asked.To.StorageId)
        );

        return ApiAnswer.Created(move);
    }

    private async Task<Move> TryCreateAsync(long userId, NewMove asked)
    {
        try
        {
            return await moves.CreateAsync(userId, asked);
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

    private static NewMove Read(RequestInput input)
    {
        var fields = input.Fields("occurredOn", "from", "to");
        var day = fields.Text("occurredOn");
        var (from, to) = (ReadSide(fields.Element("from")), ReadSide(fields.Element("to")));
        if (!DayText.HasShape(day))
        {
            throw ApiError.WrongShape();
        }

        var move = new NewMove(DayText.Real(day, "occurredOn"), from, to);
        if (from.StorageId == to.StorageId && from.Currency == to.Currency)
        {
            throw ApiError.Invalid(Reason.MoveNeedsDifference, "A move needs another storage or another currency.");
        }

        return move;
    }

    private static MoveSide ReadSide(JsonElement element)
    {
        var fields = BodyFields.Of(element, "storageId", "amountMinor", "currency");

        return new MoveSide(
            fields.Number("storageId", 1, Money.MaxAmount),
            fields.Number("amountMinor", 1, Money.MaxAmount),
            Money.Currency(fields)
        );
    }
}
