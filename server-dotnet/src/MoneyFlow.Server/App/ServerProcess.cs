using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Mail;
using MoneyFlow.Server.Seed;

namespace MoneyFlow.Server.App;

/// <summary>The running server: its connections to the database and the web app over them.</summary>
internal sealed class ServerProcess : IAsyncDisposable
{
    private readonly Database _database;
    private readonly WebApplication _app;
    private readonly ILogger<ServerProcess> _log;

    private ServerProcess(Database database, WebApplication app)
    {
        _database = database;
        _app = app;
        _log = app.Services.GetRequiredService<ILogger<ServerProcess>>();
    }

    /// <summary>The port it listens on.</summary>
    public int Port => new Uri(_app.Urls.First()).Port;

    /// <summary>Migrates the database, then listens.</summary>
    /// <param name="config">The settings.</param>
    /// <param name="output">Where the log goes.</param>
    /// <returns>The server, listening.</returns>
    /// <exception cref="ConfigError">The certificate or its key cannot be read.</exception>
    public static async Task<ServerProcess> StartAsync(ServerConfig config, Stream output)
    {
        var certificates = Certificates(config);
        var time = TimeProvider.System;
        var log = new JsonLogProvider(output, time);
        ILogger? idleLog = null;
        var database = new Database(config.Database, time, error =>
            idleLog?.Fail(error, "idle database client failed")
        );
        var app = AppFactory.Build(
            new AppSetup
            {
                Database = database,
                Address = new IPEndPoint(IPAddress.Any, config.Port),
                Certificates = certificates,
                StaticDir = config.StaticDir,
                Mail = AppMail.Of(config.Mail),
                Time = time,
                Log = log,
                LogLevel = JsonLogProvider.LevelOf(config.LogLevel),
            }
        );
        var server = new ServerProcess(database, app);
        idleLog = server._log;
        try
        {
            await server.PrepareAsync(config);

            return server;
        }
        catch
        {
            await server.DisposeAsync();

            throw;
        }
    }

    /// <summary>Runs the server until the system asks it to stop.</summary>
    /// <returns>The exit code of the program.</returns>
    public static async Task<int> RunAsync()
    {
        ServerProcess server;
        try
        {
            server = await StartAsync(ServerConfig.Parse(Settings.FromEnvironment()), Console.OpenStandardOutput());
        }
#pragma warning disable CA1031 // Whatever stops the start is written and becomes the exit code.
        catch (Exception error)
#pragma warning restore CA1031
        {
            return ReportFailure("start failed", error);
        }

        try
        {
            await server.WaitForStopAsync();
            await server.DisposeAsync();

            return 0;
        }
#pragma warning disable CA1031
        catch (Exception error)
#pragma warning restore CA1031
        {
            return ReportFailure("shutdown failed", error);
        }
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        await _app.StopAsync();
        await _app.DisposeAsync();
        await _database.DisposeAsync();
    }

    private async Task PrepareAsync(ServerConfig config)
    {
        if (config.Mail.Setup is null)
        {
            _log.Warn("email is not set up", ("missing", config.Mail.MissingKeys));
        }

        var migratorLog = _app.Services.GetRequiredService<ILogger<Migrator>>();
        await new Migrator(migratorLog, TimeProvider.System, _database).UpAsync();
        if (config.Seed is { } seed)
        {
            var seedLog = _app.Services.GetRequiredService<ILogger<FirstUserSeed>>();
            await new FirstUserSeed(seedLog, _database).RunAsync(seed);
        }

        await _app.StartAsync();
        _log.Info("listening", ("port", Port));
    }

    private async Task WaitForStopAsync()
    {
        var stopping = _app.Services.GetRequiredService<IHostApplicationLifetime>();
        using var terminated = ListenTo(PosixSignal.SIGTERM, stopping);
        using var interrupted = ListenTo(PosixSignal.SIGINT, stopping);
        await _app.WaitForShutdownAsync();
    }

    private PosixSignalRegistration ListenTo(PosixSignal signal, IHostApplicationLifetime stopping) =>
        PosixSignalRegistration.Create(signal, context =>
        {
            context.Cancel = true;
            _log.Info("shutdown", ("signal", signal.ToString()));
            stopping.StopApplication();
        });

    /// <summary>The log of the app may not exist yet, or not any more.</summary>
    private static int ReportFailure(string message, Exception error)
    {
        var line = new
        {
            Level = "error",
            Msg = message,
            Err = LoggedError.Of(error),
        };
        Console.Error.WriteLine(JsonSerializer.Serialize(line, ApiJson.Options));

        return 1;
    }

    private static X509Certificate2Collection Certificates(ServerConfig config)
    {
        var certificates = new X509Certificate2Collection();
        var pem = ReadPem("TLS_CERT_FILE", config.TlsCertFile);
        var key = ReadPem("TLS_KEY_FILE", config.TlsKeyFile);
        certificates.ImportFromPem(pem);
        certificates[0] = X509Certificate2.CreateFromPem(pem, key);

        return certificates;
    }

    private static string ReadPem(string setting, string path)
    {
        try
        {
            return File.ReadAllText(path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            throw new ConfigError($"{setting} could not be read: {path}", error);
        }
    }
}
