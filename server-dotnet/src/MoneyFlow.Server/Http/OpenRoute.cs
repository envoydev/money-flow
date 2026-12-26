namespace MoneyFlow.Server.Http;

/// <summary>Marks a route that needs no login. A route with no mark is closed, so a forgotten one fails safe.</summary>
internal sealed class OpenRoute
{
    public static readonly OpenRoute Mark = new();

    private OpenRoute() { }
}

/// <summary>Opens a route.</summary>
internal static class OpenRoutes
{
    /// <summary>Lets anyone use the route, with no session.</summary>
    /// <param name="route">The route.</param>
    /// <returns>The same route.</returns>
    public static RouteHandlerBuilder AllowAnyone(this RouteHandlerBuilder route) => route.WithMetadata(OpenRoute.Mark);
}
