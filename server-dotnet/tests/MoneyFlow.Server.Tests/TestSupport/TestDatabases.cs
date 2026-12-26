using System.Globalization;
using Microsoft.Extensions.Logging.Abstractions;
using MoneyFlow.Server.App;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Tests.TestSupport;

[assembly: AssemblyFixture(typeof(TestDatabases))]

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>
/// Gives each test class a database of its own, so the classes run side by side. A migrated one is a copy of a template
/// that is migrated once.
/// </summary>
public sealed class TestDatabases : IAsyncLifetime
{
    private const string TestSuffix = "_test";

    private readonly DatabaseConfig _config = TestEnvironment.Load(
        Environment.GetEnvironmentVariable("MONEY_FLOW_TEST_DATABASE")
    );

    private readonly SemaphoreSlim _oneCopyAtATime = new(1);
    private readonly List<string> _created = [];
    private Database? _admin;

    private Database Admin => _admin ?? throw new InvalidOperationException("the test databases are not ready");

    /// <inheritdoc />
    public async ValueTask InitializeAsync()
    {
        _admin = Open(_config with { Database = "postgres" });
        await RecreateAsync(_config.Database, template: null);
        await using var template = Open(_config);
        await new Migrator(NullLogger<Migrator>.Instance, TimeProvider.System, template).UpAsync();
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync()
    {
        foreach (var name in _created)
        {
            await Admin.ExecuteAsync($"DROP DATABASE IF EXISTS {name} WITH (FORCE)");
        }

        await Admin.DisposeAsync();
        _oneCopyAtATime.Dispose();
    }

    /// <summary>Opens a new database.</summary>
    /// <param name="migrated">True for one with every migration applied; false for an empty one.</param>
    /// <returns>Its config.</returns>
    internal async Task<DatabaseConfig> CreateAsync(bool migrated)
    {
        await _oneCopyAtATime.WaitAsync();
        try
        {
            var stem = _config.Database[..^TestSuffix.Length];
            var name = string.Create(CultureInfo.InvariantCulture, $"{stem}_{_created.Count + 1}{TestSuffix}");
            await RecreateAsync(name, migrated ? _config.Database : null);

            return _config with
            {
                Database = name,
            };
        }
        finally
        {
            _oneCopyAtATime.Release();
        }
    }

    /// <summary>Connects to a test database.</summary>
    /// <param name="config">Its config.</param>
    /// <returns>The connection pool.</returns>
    internal static Database Open(DatabaseConfig config) =>
        new(config, TimeProvider.System, error =>
            throw new InvalidOperationException("an idle test connection broke", error)
        );

    private async Task RecreateAsync(string name, string? template)
    {
        _created.Add(name);
        await Admin.ExecuteAsync($"DROP DATABASE IF EXISTS {name} WITH (FORCE)");
        await Admin.ExecuteAsync(
            template is null ? $"CREATE DATABASE {name}" : $"CREATE DATABASE {name} TEMPLATE {template}"
        );
    }
}
