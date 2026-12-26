using MoneyFlow.Server.Logging;
using Npgsql;

namespace MoneyFlow.Server.Http;

/// <summary>Turns each error into the error answer of the API, and an unexpected one into a 500 that says nothing.</summary>
/// <param name="log">The log.</param>
/// <param name="next">The rest of the pipeline.</param>
internal sealed class ErrorBoundary(ILogger<ErrorBoundary> log, RequestDelegate next)
{
    /// <summary>Handles one request.</summary>
    /// <param name="context">The request.</param>
    /// <returns>A task that ends with the answer.</returns>
    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (ApiError refusal)
        {
            await RefuseAsync(context, refusal);
        }
#pragma warning disable CA1031 // The last line of defence: the client gets no detail, the log gets the error.
        catch (Exception error) when (!context.Response.HasStarted)
#pragma warning restore CA1031
        {
            log.Fail(error, "request failed");
            var body = ErrorEnvelope.Of(ErrorCode.Internal, "Something went wrong on the server.");
            await ApiJson.WriteAsync(context.Response, StatusCodes.Status500InternalServerError, body);
        }
    }

    private async Task RefuseAsync(HttpContext context, ApiError refusal)
    {
        var fields = new List<(string Name, object? Value)>
        {
            ("code", ApiJson.Name(refusal.Code)),
            ("reason", refusal.Reason is { } reason ? ApiJson.Name(reason) : null),
        };
        if (refusal.Cause is PostgresException { ConstraintName.Length: > 0 } cause)
        {
            fields.Add(("constraint", cause.ConstraintName));
        }

        log.Info("request refused", [.. fields]);
        if (refusal.ClosesConnection)
        {
            context.Response.Headers.Connection = "close";
        }

        await ApiJson.WriteAsync(context.Response, refusal.Status, ErrorEnvelope.Of(refusal));
    }
}
