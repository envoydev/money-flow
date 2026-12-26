using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>Which database the tests can use: a `*_test` one in the local test container, and no other.</summary>
internal static class TestEnvironment
{
    private const string DefaultDatabase = "money_flow_dotnet_test";
    private const string KeptDatabase = "money_flow_test";
    private const string TestSuffix = "_test";
    private const int TestPort = 55432;

    /// <summary>Finds the file that holds the login of the test container.</summary>
    /// <param name="privateFolder">The value of `MONEY_FLOW_PRIVATE`, or null.</param>
    /// <returns>The path of the file.</returns>
    public static string EnvFile(string? privateFolder)
    {
        if (string.IsNullOrEmpty(privateFolder))
        {
            return Path.Combine(RepositoryRoot(), "private", ".env.test");
        }

        var folder = privateFolder.StartsWith("~/", StringComparison.Ordinal)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), privateFolder[2..])
            : privateFolder;

        return Path.Combine(folder, ".env.test");
    }

    /// <summary>Reads the login and names the database of this run.</summary>
    /// <param name="database">The value of `MONEY_FLOW_TEST_DATABASE`; the default one when it is empty.</param>
    /// <returns>The checked config.</returns>
    public static DatabaseConfig Load(string? database)
    {
        var values = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (var line in File.ReadLines(EnvFile(Environment.GetEnvironmentVariable("MONEY_FLOW_PRIVATE"))))
        {
            var split = line.IndexOf('=', StringComparison.Ordinal);
            if (split > 0 && !line.StartsWith('#'))
            {
                values[line[..split].Trim()] = line[(split + 1)..].Trim().Trim('"', '\'');
            }
        }

        values["PGDATABASE"] = string.IsNullOrEmpty(database) ? DefaultDatabase : database;

        return Checked(DatabaseConfig.Parse(new Settings(values)));
    }

    /// <summary>Refuses a database that is not for tests.</summary>
    /// <param name="config">The config.</param>
    /// <returns>The same config.</returns>
    /// <exception cref="InvalidOperationException">The name, the host or the port is another one.</exception>
    public static DatabaseConfig Checked(DatabaseConfig config)
    {
        if (!config.Database.EndsWith(TestSuffix, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("refusing to touch a database whose name does not end in _test");
        }

        if (config.Database == KeptDatabase)
        {
            throw new InvalidOperationException("refusing to touch money_flow_test, which holds data to keep");
        }

        if (config.Host is not ("localhost" or "127.0.0.1"))
        {
            throw new InvalidOperationException("refusing to touch a database that is not on localhost");
        }

        return config.Port == TestPort
            ? config
            : throw new InvalidOperationException("refusing to touch a database that is not on port 55432");
    }

    /// <summary>Finds the folder that holds `server/migrations`.</summary>
    /// <returns>Its path.</returns>
    public static string RepositoryRoot()
    {
        for (var folder = new DirectoryInfo(AppContext.BaseDirectory); folder is not null; folder = folder.Parent)
        {
            if (Directory.Exists(Path.Combine(folder.FullName, "server", "migrations")))
            {
                return folder.FullName;
            }
        }

        throw new DirectoryNotFoundException("no parent folder holds server/migrations");
    }
}
