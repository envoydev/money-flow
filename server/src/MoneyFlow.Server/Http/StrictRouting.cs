using Microsoft.AspNetCore.Routing.Patterns;

namespace MoneyFlow.Server.Http;

/// <summary>
/// Keeps the paths of the API exact. The router of ASP.NET Core ignores the case of a path and a slash at its end, and
/// answers 405 for another method; here each of them is an unknown path.
/// </summary>
internal static class StrictRouting
{
    private const int MaxParameterLength = 100;

    /// <summary>Gives the router the path that the client sent, or refuses one with a broken escape.</summary>
    /// <param name="context">The request.</param>
    /// <param name="next">The rest of the pipeline.</param>
    /// <returns>A task that ends with the answer.</returns>
    public static Task ReadPathAsync(HttpContext context, RequestDelegate next)
    {
        if (RequestTarget.Of(context).DecodedPath() is not { } path)
        {
            var body = ErrorEnvelope.Of(ErrorCode.ValidationFailed, "The request URL is not valid.");

            return ApiJson.WriteAsync(context.Response, StatusCodes.Status400BadRequest, body);
        }

        context.Request.Path = path.StartsWith('/') ? path : $"/{path}";

        return next(context);
    }

    /// <summary>Forgets the route when the path is not exactly its own.</summary>
    /// <param name="context">The request, after the router.</param>
    /// <param name="next">The rest of the pipeline.</param>
    /// <returns>A task that ends with the answer.</returns>
    public static Task CheckRouteAsync(HttpContext context, RequestDelegate next)
    {
        if (context.GetEndpoint() is not RouteEndpoint route || !Fits(route.RoutePattern, context.Request.Path))
        {
            context.SetEndpoint(null);
        }

        return next(context);
    }

    private static bool Fits(RoutePattern pattern, string? path)
    {
        var segments = (path ?? string.Empty).Split('/')[1..];

        return segments.Length == pattern.PathSegments.Count
            && segments.Zip(pattern.PathSegments).All(pair => Fits(pair.Second, pair.First));
    }

    private static bool Fits(RoutePatternPathSegment pattern, string segment) =>
        pattern.Parts[0] is RoutePatternLiteralPart literal
            ? literal.Content == segment
            : segment.Length is > 0 and <= MaxParameterLength;
}
