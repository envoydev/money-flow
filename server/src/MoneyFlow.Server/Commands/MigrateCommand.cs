using System.Text.Json;
using MoneyFlow.Server.App;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Commands;

/// <summary>`migrate`: brings the schema up to date with no server.</summary>
internal static class MigrateCommand
{
    /// <summary>Runs the command.</summary>
    /// <returns>The exit code: 0 when the schema is up to date.</returns>
    public static async Task<int> RunAsync()
    {
        try
        {
            var log = new LineLog();
            var config = DatabaseConfig.Parse(Settings.FromEnvironment());
            await using var database = new Database(config, TimeProvider.System, error =>
                LineLog.Fail("idle database client failed", error)
            );
            await new Migrator(log, TimeProvider.System, database).UpAsync();
            LineLog.Write("info", "migrations up to date", []);

            return 0;
        }
#pragma warning disable CA1031 // Whatever stops the command is written and becomes the exit code.
        catch (Exception error)
#pragma warning restore CA1031
        {
            LineLog.Fail("migrate failed", error);

            return 1;
        }
    }

    /// <summary>One line of JSON for each step, with the level as a word.</summary>
    private sealed class LineLog : ILogger<Migrator>
    {
        public static void Write(string level, string message, IEnumerable<(string Name, object? Value)> fields)
        {
            var line = new Dictionary<string, object?>(StringComparer.Ordinal) { ["level"] = level, ["msg"] = message };
            foreach (var (name, value) in fields)
            {
                line[name] = value;
            }

            Console.Out.WriteLine(JsonSerializer.Serialize(line, ApiJson.Options));
        }

        public static void Fail(string message, Exception error) =>
            Write("error", message, [("err", LoggedError.Of(error))]);

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter
        ) =>
            Write(
                logLevel == LogLevel.Warning ? "warn" : "info",
                formatter(state, exception),
                (state as LogEvent)?.Fields ?? []
            );
    }
}
