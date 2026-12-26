using Microsoft.AspNetCore.Http.Features;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Http;

/// <summary>Logs the start of each request, and gives all its log lines one id.</summary>
/// <param name="log">The log.</param>
/// <param name="next">The rest of the pipeline.</param>
internal sealed class RequestLog(ILogger<RequestLog> log, RequestDelegate next)
{
    private const string Digits = "0123456789abcdefghijklmnopqrstuvwxyz";

    private long _lastId;

    /// <summary>Handles one request.</summary>
    /// <param name="context">The request.</param>
    /// <returns>A task that ends with the answer.</returns>
    public async Task InvokeAsync(HttpContext context)
    {
        using var scope = log.BeginScope(new LogEvent("request", [("reqId", NextId())]));
        log.Info("incoming request", ("req", LoggedRequest.Of(context)));
        await next(context);
    }

    private string NextId()
    {
        var text = string.Empty;
        for (var id = Interlocked.Increment(ref _lastId); id > 0; id /= Digits.Length)
        {
            text = Digits[(int)(id % Digits.Length)] + text;
        }

        return $"req-{text}";
    }

    /// <summary>A query can hold a search text, which is private, so only the path is logged.</summary>
    private sealed record LoggedRequest(string Method, string Url, string Host, string? RemoteAddress, int RemotePort)
    {
        public static LoggedRequest Of(HttpContext context) =>
            new(
                context.Request.Method,
                context.Features.GetRequiredFeature<IHttpRequestFeature>().RawTarget.Split('?')[0],
                context.Request.Host.Value ?? string.Empty,
                context.Connection.RemoteIpAddress?.ToString(),
                context.Connection.RemotePort
            );
    }
}
