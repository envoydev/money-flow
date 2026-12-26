using MoneyFlow.Server.Account;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Bills;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Moves;
using MoneyFlow.Server.Records;
using MoneyFlow.Server.Savings;
using MoneyFlow.Server.Storages;

namespace MoneyFlow.Server.App;

/// <summary>Every feature of the API, one line for each.</summary>
internal static class ApiRoutes
{
    /// <summary>Adds the features.</summary>
    /// <param name="services">The services of the app.</param>
    public static void Add(IServiceCollection services)
    {
        services.AddSingleton<IRoutes, HealthRoute>();
        services.AddSingleton<IRoutes, AuthRoutes>();
        services.AddSingleton<IRoutes, EmailRoutes>();
        services.AddSingleton<IRoutes, ResetRoutes>();
        services.AddSingleton<IRoutes, StorageRoutes>();
        services.AddSingleton<IRoutes, MoveRoutes>();
        services.AddSingleton<IRoutes, SavingsRoutes>();
        services.AddSingleton<IRoutes, BillRoutes>();
        services.AddSingleton<IRoutes, RecordRoutes>();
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
