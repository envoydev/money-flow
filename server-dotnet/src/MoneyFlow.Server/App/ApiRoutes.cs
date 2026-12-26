using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.App;

/// <summary>Every feature of the API, one line for each.</summary>
internal static class ApiRoutes
{
    /// <summary>Adds the features.</summary>
    /// <param name="services">The services of the app.</param>
    public static void Add(IServiceCollection services)
    {
        services.AddSingleton<IRoutes, HealthRoute>();
    }

    /// <summary>Maps the routes of every feature.</summary>
    /// <param name="routes">The router of the app.</param>
    public static void Map(IEndpointRouteBuilder routes)
    {
        foreach (var feature in routes.ServiceProvider.GetServices<IRoutes>())
        {
            feature.Map(routes);
        }
    }
}
