using System.Buffers;
using System.Text.Json;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Logging;

/// <summary>Writes each event as one line of JSON, with the field names and the level numbers of the log so far.</summary>
/// <param name="output">Where the lines go.</param>
/// <param name="time">The clock.</param>
internal sealed class JsonLogProvider(Stream output, TimeProvider time) : ILoggerProvider, ISupportExternalScope
{
    private readonly Lock _oneLineAtATime = new();
    private IExternalScopeProvider _scopes = new LoggerExternalScopeProvider();

    /// <summary>Reads a level name of the `LOG_LEVEL` setting.</summary>
    /// <param name="name">The name.</param>
    /// <returns>The level.</returns>
    /// <exception cref="ArgumentException">There is no such level.</exception>
    public static LogLevel LevelOf(string name) =>
        name switch
        {
            "trace" => LogLevel.Trace,
            "debug" => LogLevel.Debug,
            "info" => LogLevel.Information,
            "warn" => LogLevel.Warning,
            "error" => LogLevel.Error,
            "fatal" => LogLevel.Critical,
            "silent" => LogLevel.None,
            _ => throw new ArgumentException($"default level:{name} must be included in custom levels", nameof(name)),
        };

    /// <inheritdoc />
    public ILogger CreateLogger(string categoryName) => new JsonLogger(this);

    /// <inheritdoc />
    public void SetScopeProvider(IExternalScopeProvider scopeProvider) => _scopes = scopeProvider;

    /// <inheritdoc />
    public void Dispose() => output.Flush();

    private void Write(LogLevel level, string message, LogEvent? entry, Exception? error)
    {
        var line = new ArrayBufferWriter<byte>();
        using (var json = new Utf8JsonWriter(line, new JsonWriterOptions { Encoder = ApiJson.Options.Encoder }))
        {
            json.WriteStartObject();
            json.WriteNumber("level", (int)level * 10 + 10);
            json.WriteNumber("time", time.GetUtcNow().ToUnixTimeMilliseconds());
            json.WriteNumber("pid", Environment.ProcessId);
            json.WriteString("hostname", Environment.MachineName);
            _scopes.ForEachScope(static (scope, json) => WriteFields(json, scope as LogEvent), json);
            WriteFields(json, entry);
            if (error is not null)
            {
                WriteField(json, "err", LoggedError.Of(error));
            }

            json.WriteString("msg", message);
            json.WriteEndObject();
        }

        line.Write("\n"u8);
        lock (_oneLineAtATime)
        {
            output.Write(line.WrittenSpan);
            output.Flush();
        }
    }

    private static void WriteFields(Utf8JsonWriter json, LogEvent? entry)
    {
        foreach (var (name, value) in entry?.Fields ?? [])
        {
            WriteField(json, name, value);
        }
    }

    private static void WriteField(Utf8JsonWriter json, string name, object? value)
    {
        json.WritePropertyName(name);
        JsonSerializer.Serialize(json, value, ApiJson.Options);
    }

    private sealed class JsonLogger(JsonLogProvider provider) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => provider._scopes.Push(state);

        public bool IsEnabled(LogLevel logLevel) => logLevel != LogLevel.None;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter
        ) => provider.Write(logLevel, formatter(state, exception), state as LogEvent, exception);
    }
}
