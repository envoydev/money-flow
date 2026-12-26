using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Http;

/// <summary>Logs the end of each request.</summary>
/// <param name="log">The log.</param>
/// <param name="time">The clock.</param>
/// <param name="next">The rest of the pipeline.</param>
internal sealed class AnswerLog(ILogger<AnswerLog> log, TimeProvider time, RequestDelegate next)
{
    /// <summary>Handles one request.</summary>
    /// <param name="context">The request.</param>
    /// <returns>A task that ends with the answer.</returns>
    public async Task InvokeAsync(HttpContext context)
    {
        var started = time.GetTimestamp();
        await next(context);
        log.Info(
            "request completed",
            ("res", new { context.Response.StatusCode }),
            ("responseTime", (long)time.GetElapsedTime(started).TotalMilliseconds)
        );
    }
}
