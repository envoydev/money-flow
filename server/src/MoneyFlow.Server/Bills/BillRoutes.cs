using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Records;
using Npgsql;

namespace MoneyFlow.Server.Bills;

/// <summary>The bills of a period, and their payment.</summary>
/// <param name="log">The log.</param>
/// <param name="bills">The bills.</param>
internal sealed class BillRoutes(ILogger<BillRoutes> log, BillStore bills) : IRoutes
{
    private const string PaidPath = "/api/bills/{id}/paid";

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead("/api/bills", ListAsync);
        routes.MapPut(PaidPath, PayAsync);
        routes.MapDelete(PaidPath, UndoAsync);
    }

    private async Task<IResult> ListAsync(SignedIn who, RequestInput input)
    {
        var query = input.Query.Only("period", "today");
        var period = query.RequiredText("period", DayText.HasShape);
        var today = query.RequiredText("today", DayText.HasShape);
        var items = await bills.ListAsync(who.UserId, DayText.Real(period, "period"), DayText.Real(today, "today"));

        return ApiAnswer.Ok(new Page(items));
    }

    private async Task<IResult> PayAsync(SignedIn who, RowId row, RequestInput input)
    {
        var bill = await TryPayAsync(who.UserId, row.Value, ReadPayment(input));
        log.Info("bill paid", ("userId", who.UserId), ("recordId", row.Value));

        return ApiAnswer.Ok(bill);
    }

    private async Task<Bill> TryPayAsync(long userId, long id, Payment payment)
    {
        try
        {
            return await bills.PayAsync(userId, id, payment);
        }
        catch (PostgresException error) when (error.IsUnknownReference())
        {
            throw ApiError.Invalid(Reason.StorageUnknown, "Unknown storage.", error);
        }
    }

    private async Task<IResult> UndoAsync(SignedIn who, RowId row, RequestInput input)
    {
        var today = input.Query.Only("today").RequiredText("today", DayText.HasShape);
        var bill = await bills.UndoAsync(who.UserId, row.Value, DayText.Real(today, "today"));
        log.Info("bill payment undone", ("userId", who.UserId), ("recordId", row.Value));

        return ApiAnswer.Ok(bill);
    }

    private static Payment ReadPayment(RequestInput input)
    {
        var fields = input.Fields("paidOn", "storageId", "saving");
        var day = fields.Text("paidOn");
        var storageId = fields.OptionalNumber("storageId", 1, Money.MaxAmount);
        var saving = SavingRule.Typed(fields);
        if (!DayText.HasShape(day))
        {
            throw ApiError.WrongShape();
        }

        return new Payment(DayText.Real(day, "paidOn"), storageId, SavingRule.Name(saving));
    }

    private sealed record Page(IReadOnlyList<Bill> Items);
}
