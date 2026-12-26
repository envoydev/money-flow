using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using Npgsql;

namespace MoneyFlow.Server.App;

/// <summary>Tells whether the server and its database answer.</summary>
/// <param name="log">The log.</param>
/// <param name="time">The clock.</param>
/// <param name="database">The database.</param>
internal sealed class HealthRoute(ILogger<HealthRoute> log, TimeProvider time, Database database) : IRoutes
{
    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(2);

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes) => routes.MapRead("/api/health", AnswerAsync).AllowAnyone();

    private async Task<IResult> AnswerAsync()
    {
        try
        {
            await database.ExecuteAsync("SELECT 1").WaitAsync(Patience, time);

            return ApiAnswer.Ok(new { Status = "ok" });
        }
        catch (Exception error) when (error is NpgsqlException or TimeoutException)
        {
            log.Warn(error, "health check failed");

            return ApiAnswer.Unavailable(ErrorEnvelope.Of(ErrorCode.Internal, "The database does not answer."));
        }
    }
}
