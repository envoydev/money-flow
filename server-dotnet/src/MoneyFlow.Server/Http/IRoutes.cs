namespace MoneyFlow.Server.Http;

/// <summary>The routes of one feature.</summary>
internal interface IRoutes
{
    /// <summary>Maps them.</summary>
    /// <param name="routes">The router of the app.</param>
    void Map(IEndpointRouteBuilder routes);
}
