using System.Security.Authentication;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.AspNetCore.Server.Kestrel.Https;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.App;

/// <summary>Builds the web app: the server, the services and the pipeline of a request.</summary>
internal static class AppFactory
{
    /// <summary>Builds the app and starts nothing.</summary>
    /// <param name="setup">What it is built from.</param>
    /// <returns>The app.</returns>
    public static WebApplication Build(AppSetup setup)
    {
        var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions());
        builder
            .WebHost.UseKestrelCore()
            .UseKestrelHttpsConfiguration()
            .ConfigureKestrel(kestrel => Listen(kestrel, setup));
        AddLog(builder.Logging, setup);
        builder.Services.AddRoutingCore();
        AppServices.Add(builder.Services, setup);
        var app = builder.Build();
        UsePipeline(app, setup.StaticDir);
        setup.Routes(app);

        return app;
    }

    private static void UsePipeline(WebApplication app, string? staticDir)
    {
        app.Use(AnswerHeaders.SetConnectionAsync);
        app.UseMiddleware<RequestLog>();
        app.Use(StrictRouting.ReadPathAsync);
        app.Use(AnswerHeaders.SetSecurityAsync);
        app.UseMiddleware<AnswerLog>();
        app.UseMiddleware<ErrorBoundary>();
        app.UseRouting();
        app.Use(StrictRouting.CheckRouteAsync);
        app.UseMiddleware<SessionGuard>();
        app.UseMiddleware<RequestInputReader>();
        if (staticDir is not null)
        {
            StaticFiles.Use(app, staticDir);
        }

        app.Use(AnswerNotFoundAsync);
    }

    private static Task AnswerNotFoundAsync(HttpContext context, RequestDelegate next) =>
        context.GetEndpoint() is null
            ? ApiJson.WriteAsync(
                context.Response,
                StatusCodes.Status404NotFound,
                ErrorEnvelope.Of(ErrorCode.NotFound, "Not found.")
            )
            : next(context);

    private static void Listen(KestrelServerOptions kestrel, AppSetup setup)
    {
        kestrel.AddServerHeader = false;
        // The reader of the body has the limit, because its answer must be the one of the API.
        kestrel.Limits.MaxRequestBodySize = null;
        kestrel.Limits.KeepAliveTimeout = TimeSpan.FromSeconds(AnswerHeaders.KeepAliveSeconds);
        kestrel.Listen(setup.Address, listen =>
        {
            listen.Protocols = HttpProtocols.Http1;
            if (setup.Certificates is { } certificates)
            {
                listen.UseHttps(
                    new HttpsConnectionAdapterOptions
                    {
                        ServerCertificate = certificates[0],
                        ServerCertificateChain = [.. certificates.Skip(1)],
                        SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13,
                    }
                );
            }
        });
    }

    private static void AddLog(ILoggingBuilder logging, AppSetup setup)
    {
        logging.SetMinimumLevel(setup.LogLevel);
        // The request logs of the framework hold the query, which can be private.
        logging.AddFilter("Microsoft", LogLevel.Error).AddFilter("System", LogLevel.Error);
        if (setup.Log is not null)
        {
            logging.AddProvider(setup.Log);
        }
    }
}
