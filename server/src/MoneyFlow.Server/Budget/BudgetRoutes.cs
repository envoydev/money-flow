using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Names;

namespace MoneyFlow.Server.Budget;

/// <summary>The month budget and its plans.</summary>
/// <param name="log">The log.</param>
/// <param name="budgets">The budget.</param>
internal sealed class BudgetRoutes(ILogger<BudgetRoutes> log, BudgetStore budgets) : IRoutes
{
    private static readonly TextLength TypedName = new(0, 200);

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead("/api/budget", ShowAsync);
        routes.MapPut("/api/budget/plans", SetPlanAsync);
        routes.MapPost("/api/budget/plans/copy", CopyPlansAsync);
    }

    private async Task<IResult> ShowAsync(SignedIn who, RequestInput input)
    {
        var query = input.Query.Only("month", "day");
        var month = query.Text("month", IsMonth);
        var day = query.Text("day", DayText.HasShape);

        return (month, day) switch
        {
            (not null, null) => ApiAnswer.Ok(await budgets.ForMonthAsync(who.UserId, month)),
            (null, not null) => ApiAnswer.Ok(await budgets.ForDayAsync(who.UserId, DayText.Real(day, "day"))),
            _ => throw ApiError.Invalid(Reason.RequestInvalid, "Give exactly one of month or day."),
        };
    }

    private async Task<IResult> SetPlanAsync(SignedIn who, RequestInput input)
    {
        var change = ReadPlan(input);
        var changed = await budgets.SetPlanAsync(who.UserId, change);
        if (changed.PlanId is not null)
        {
            log.Info(
                change.AmountMinor == 0 ? "plan removed" : "plan set",
                ("userId", who.UserId),
                ("planId", changed.PlanId),
                ("month", change.Month)
            );
        }

        return ApiAnswer.Ok(changed.Line);
    }

    private async Task<IResult> CopyPlansAsync(SignedIn who, RequestInput input)
    {
        var month = ReadMonth(input.Fields("month"));
        var result = await budgets.CopyPlansAsync(who.UserId, month);
        if (result.Copied > 0)
        {
            log.Info("plans copied", ("userId", who.UserId), ("month", month), ("count", result.Copied));
        }

        return ApiAnswer.Ok(result);
    }

    private static PlanChange ReadPlan(RequestInput input)
    {
        var fields = input.Fields("month", "category", "currency", "amountMinor");
        var month = ReadMonth(fields);
        var category = fields.Text("category", TypedName);
        var currency = Money.Currency(fields);
        var amount = fields.Number("amountMinor", 0, Money.MaxAmount);

        return new PlanChange(month, NameText.Category(category), currency, amount);
    }

    private static string ReadMonth(BodyFields fields) =>
        fields.Text("month") is var month && IsMonth(month) ? month : throw ApiError.WrongShape();

    /// <summary>A month is `YYYY-MM`; the year 0000 is none.</summary>
    private static bool IsMonth(string text) =>
        DayText.IsReal(BudgetSql.FirstDay(text)) && !text.StartsWith("0000", StringComparison.Ordinal);
}
