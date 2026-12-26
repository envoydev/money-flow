using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Names;

namespace MoneyFlow.Server.Periods;

/// <summary>The periods, the names that the forms offer, and the settings of the user.</summary>
/// <param name="log">The log.</param>
/// <param name="periods">The periods.</param>
/// <param name="names">The names.</param>
internal sealed class PeriodRoutes(ILogger<PeriodRoutes> log, PeriodStore periods, NameLists names) : IRoutes
{
    private const string SettingsPath = "/api/settings";
    private const int LastStartDay = 28;

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead("/api/periods", ListAsync);
        routes.MapRead("/api/periods/{start}/categories", ListCategoriesAsync);
        routes.MapRead("/api/periods/{start}/balances", ListBalancesAsync);
        routes.MapRead("/api/names", ListNamesAsync);
        routes.MapRead(SettingsPath, ShowSettingsAsync);
        routes.MapPut(SettingsPath, ChangeSettingsAsync);
    }

    private async Task<IResult> ListAsync(SignedIn who, RequestInput input)
    {
        var today = input.Query.Only("today").RequiredText("today", DayText.HasShape);

        return ApiAnswer.Ok(await periods.ListAsync(who.UserId, DayText.Real(today, "today")));
    }

    private async Task<IResult> ListCategoriesAsync(SignedIn who, PathDay start) =>
        ApiAnswer.Ok(await periods.CategoriesAsync(who.UserId, start.Value));

    private async Task<IResult> ListBalancesAsync(SignedIn who, PathDay start) =>
        ApiAnswer.Ok(await periods.BalancesAsync(who.UserId, start.Value));

    private async Task<IResult> ListNamesAsync(SignedIn who) => ApiAnswer.Ok(await names.ListAsync(who.UserId));

    private async Task<IResult> ShowSettingsAsync(SignedIn who) =>
        ApiAnswer.Ok(new Settings(await periods.StartDayAsync(who.UserId)));

    private async Task<IResult> ChangeSettingsAsync(SignedIn who, RequestInput input)
    {
        var day = input.Fields("periodStartDay").Number("periodStartDay", 1, LastStartDay);
        var change = await periods.ChangeStartDayAsync(who.UserId, day);
        log.Info(
            "period start day changed",
            ("userId", who.UserId),
            ("periodStartDay", change.PeriodStartDay),
            ("recordsMoved", change.RecordsMoved)
        );

        return ApiAnswer.Ok(change);
    }

    private sealed record Settings(long PeriodStartDay);
}
