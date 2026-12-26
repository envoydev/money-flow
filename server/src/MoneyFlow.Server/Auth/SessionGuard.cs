using System.Security.Cryptography;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Auth;

/// <summary>
/// Lets a request with no session reach only the open routes, before its body is read. A request that writes must also
/// send the XSRF token in a header, which another site cannot do.
/// </summary>
/// <param name="log">The log.</param>
/// <param name="sessions">The sessions.</param>
/// <param name="next">The rest of the pipeline.</param>
internal sealed class SessionGuard(ILogger<SessionGuard> log, SessionStore sessions, RequestDelegate next)
{
    private const string XsrfHeader = "X-XSRF-TOKEN";

    /// <summary>Handles one request.</summary>
    /// <param name="context">The request.</param>
    /// <returns>A task that ends with the answer.</returns>
    public Task InvokeAsync(HttpContext context)
    {
        var isOpen = context.GetEndpoint() is not { } route || route.Metadata.GetMetadata<OpenRoute>() is not null;

        return isOpen ? next(context) : CheckAsync(context);
    }

    private async Task CheckAsync(HttpContext context)
    {
        var token = SessionCookies.ReadSession(context.Request);
        var session = token is null ? null : await sessions.FindActiveAsync(token);
        if (token is null || session is null)
        {
            await AnswerNoSessionAsync(context.Response);
        }
        else if (Writes(context.Request) && !Fits(context.Request.Headers[XsrfHeader], session))
        {
            log.Warn("xsrf check failed", ("userId", session.User.Id));
            await AnswerNoXsrfAsync(context.Response);
        }
        else
        {
            if (session.RenewDue)
            {
                await RenewAsync(context, session, token);
            }

            context.Features.Set(new SignedIn(session.User, session.Id));
            await next(context);
        }
    }

    private async Task RenewAsync(HttpContext context, ActiveSession session, string token)
    {
        await sessions.RenewAsync(session.Id);
        SessionCookies.SetSession(context.Response, token);
        if (SessionCookies.ReadXsrf(context.Request) is { } xsrf && Fits(xsrf, session))
        {
            SessionCookies.SetXsrf(context.Response, xsrf);
        }
    }

    private static bool Writes(HttpRequest request) =>
        !HttpMethods.IsGet(request.Method)
        && !HttpMethods.IsHead(request.Method)
        && !HttpMethods.IsOptions(request.Method);

    private static bool Fits(string? xsrf, ActiveSession session) =>
        !string.IsNullOrEmpty(xsrf)
        && CryptographicOperations.FixedTimeEquals(SessionStore.HashOf(xsrf), session.XsrfHash);

    private static Task AnswerNoSessionAsync(HttpResponse response)
    {
        SessionCookies.Clear(response);

        return ApiJson.WriteAsync(
            response,
            StatusCodes.Status401Unauthorized,
            ErrorEnvelope.Of(ErrorCode.Unauthenticated, "Sign in to continue.")
        );
    }

    private static Task AnswerNoXsrfAsync(HttpResponse response) =>
        ApiJson.WriteAsync(
            response,
            StatusCodes.Status403Forbidden,
            ErrorEnvelope.Of(ErrorCode.CsrfFailed, "The request could not be verified. Reload the page and try again.")
        );
}
