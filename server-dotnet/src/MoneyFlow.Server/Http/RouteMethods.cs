namespace MoneyFlow.Server.Http;

/// <summary>Maps a route that reads; the API answers `HEAD` wherever it answers `GET`.</summary>
internal static class RouteMethods
{
    private static readonly string[] Reading = [HttpMethods.Get, HttpMethods.Head];

    /// <summary>Maps `GET` and `HEAD` of a path.</summary>
    /// <param name="routes">The router.</param>
    /// <param name="path">The path.</param>
    /// <param name="handler">What answers.</param>
    /// <returns>The route, for more settings.</returns>
    public static RouteHandlerBuilder MapRead(this IEndpointRouteBuilder routes, string path, Delegate handler) =>
        routes.MapMethods(path, Reading, handler);
}
