using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Names;
using Npgsql;

namespace MoneyFlow.Server.Savings;

/// <summary>The savings, the set-aside lists and their goals.</summary>
/// <param name="log">The log.</param>
/// <param name="database">The database.</param>
/// <param name="savings">The savings.</param>
internal sealed class SavingsRoutes(ILogger<SavingsRoutes> log, Database database, SavingsStore savings) : IRoutes
{
    private const string Path = "/api/savings";
    private const string GoalsPath = "/api/savings/goals";

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead(Path, ListAsync);
        routes.MapPost(Path, CreateAsync);
        routes.MapPut(GoalsPath, SetGoalAsync);
        routes.MapDelete(GoalsPath, RemoveGoalAsync);
    }

    private async Task<IResult> ListAsync(SignedIn who, RequestInput input)
    {
        var period = input.Query.Only("period").RequiredText("period", DayText.HasShape);

        return ApiAnswer.Ok(new Page(await savings.ListAsync(who.UserId, DayText.Real(period, "period"))));
    }

    private async Task<IResult> CreateAsync(SignedIn who, RequestInput input)
    {
        var (name, ukrainian) = SavingsRequests.New(input);
        var added = await NameStore.Categories.AddAsync(database, who.UserId, name, ukrainian);
        var answer = new AddedSaving(added.Name, added.Created);
        if (!added.Created)
        {
            return ApiAnswer.Ok(answer);
        }

        log.Info("saving created", ("userId", who.UserId), ("categoryId", added.Id));

        return ApiAnswer.Created(answer);
    }

    private async Task<IResult> SetGoalAsync(SignedIn who, RequestInput input)
    {
        var (key, goal) = SavingsRequests.Goal(input);
        var stored = await TrySetGoalAsync(who.UserId, key, goal);
        log.Info("savings goal set", ("userId", who.UserId), ("categoryId", stored.CategoryId));

        return ApiAnswer.Ok(stored.Goal);
    }

    private async Task<SetGoal> TrySetGoalAsync(long userId, GoalKey key, Goal goal)
    {
        try
        {
            return await savings.SetGoalAsync(userId, key, goal);
        }
        catch (PostgresException error) when (error.IsUnknownReference())
        {
            throw ApiError.Invalid(Reason.CurrencyUnknown, "Unknown currency.", error);
        }
    }

    private async Task<IResult> RemoveGoalAsync(SignedIn who, RequestInput input)
    {
        if (await savings.RemoveGoalAsync(who.UserId, SavingsRequests.Key(input.Query)) is { } categoryId)
        {
            log.Info("savings goal removed", ("userId", who.UserId), ("categoryId", categoryId));
        }

        return ApiAnswer.NoContent();
    }

    private sealed record Page(IReadOnlyList<SavingsLine> Items);

    private sealed record AddedSaving(string Category, bool Created);
}
