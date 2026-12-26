using MoneyFlow.Server.Auth;

namespace MoneyFlow.Server.App;

/// <summary>Where PostgreSQL is.</summary>
internal sealed record DatabaseConfig(string Host, int Port, string Database, string User, string Password)
{
    private const int DefaultPort = 5432;

    /// <summary>Reads the five `PG*` settings.</summary>
    /// <param name="settings">The environment.</param>
    /// <returns>The address and the login of the database.</returns>
    /// <exception cref="ConfigError">A setting is missing or wrong.</exception>
    public static DatabaseConfig Parse(Settings settings) =>
        new(
            settings.Required("PGHOST"),
            settings.Port("PGPORT", DefaultPort),
            settings.Required("PGDATABASE"),
            settings.Required("PGUSER"),
            settings.Required("PGPASSWORD")
        );
}

/// <summary>The first user and the folder of the extraction that the first start imports.</summary>
internal sealed record SeedConfig(string Username, string Password, string Folder)
{
    private const string DefaultFolder = "/seed";

    /// <summary>Reads the first user.</summary>
    /// <param name="settings">The environment.</param>
    /// <returns>The user, or null when no first user is named.</returns>
    /// <exception cref="ConfigError">Only one of the two settings is set, or one breaks its rule.</exception>
    public static SeedConfig? Parse(Settings settings)
    {
        if (settings.Text("SEED_USERNAME") is null && settings.Text("SEED_PASSWORD") is null)
        {
            return null;
        }

        var username = Credentials.NormalizeUsername(settings.Required("SEED_USERNAME"));
        var password = settings.Required("SEED_PASSWORD");
        if (!Credentials.IsUsername(username))
        {
            throw new ConfigError("environment variable SEED_USERNAME must be 3-32 of a-z, 0-9, ., _, -");
        }

        CheckPassword(password);

        return new SeedConfig(username, password, settings.Text("SEED_DIR") ?? DefaultFolder);
    }

    private static void CheckPassword(string password)
    {
        if (password.Length < Credentials.MinPassword)
        {
            throw new ConfigError(
                $"environment variable SEED_PASSWORD must be at least {Credentials.MinPassword} characters"
            );
        }

        if (password.Length > Credentials.MaxPassword)
        {
            throw new ConfigError(
                $"environment variable SEED_PASSWORD must be at most {Credentials.MaxPassword} characters"
            );
        }
    }
}

/// <summary>Everything the server reads from its environment.</summary>
internal sealed record ServerConfig
{
    /// <summary>The port when none is set.</summary>
    public const int DefaultPort = 8443;

    private const string DefaultLogLevel = "info";

    public required int Port { get; init; }

    public required string TlsCertFile { get; init; }

    public required string TlsKeyFile { get; init; }

    public required string? StaticDir { get; init; }

    public required string LogLevel { get; init; }

    public required DatabaseConfig Database { get; init; }

    public required SeedConfig? Seed { get; init; }

    public required MailConfig Mail { get; init; }

    /// <summary>Reads the settings of the server.</summary>
    /// <param name="settings">The environment.</param>
    /// <returns>The checked config.</returns>
    /// <exception cref="ConfigError">A setting other than a mail one is missing or wrong.</exception>
    public static ServerConfig Parse(Settings settings) =>
        new()
        {
            Port = settings.Port("PORT", DefaultPort),
            TlsCertFile = settings.Required("TLS_CERT_FILE"),
            TlsKeyFile = settings.Required("TLS_KEY_FILE"),
            StaticDir = settings.Text("STATIC_DIR"),
            LogLevel = settings.Text("LOG_LEVEL") ?? DefaultLogLevel,
            Database = DatabaseConfig.Parse(settings),
            Seed = SeedConfig.Parse(settings),
            Mail = MailConfig.Parse(settings),
        };
}
