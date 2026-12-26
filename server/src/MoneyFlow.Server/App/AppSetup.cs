using System.Net;
using System.Security.Cryptography.X509Certificates;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Mail;

namespace MoneyFlow.Server.App;

/// <summary>What the web app is built from.</summary>
internal sealed record AppSetup
{
    public required Database Database { get; init; }

    public required IPEndPoint Address { get; init; }

    /// <summary>The certificate and the ones that sign it; null for plain HTTP, which the tests alone use.</summary>
    public X509Certificate2Collection? Certificates { get; init; }

    /// <summary>The folder of the built web pages; null when this server sends the API alone.</summary>
    public string? StaticDir { get; init; }

    /// <summary>Maps the routes; a test of the pipeline maps its own.</summary>
    public Action<IEndpointRouteBuilder> Routes { get; init; } = ApiRoutes.Map;

    public AppMail Mail { get; init; } = new(null, []);

    public TimeProvider Time { get; init; } = TimeProvider.System;

    public ILoggerProvider? Log { get; init; }

    public LogLevel LogLevel { get; init; } = LogLevel.Information;
}
