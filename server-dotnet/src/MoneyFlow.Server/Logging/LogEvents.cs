namespace MoneyFlow.Server.Logging;

/// <summary>Writes an event as a fixed text with fields, so the text never holds a value.</summary>
internal static class LogEvents
{
    /// <summary>Writes something that happened as it should.</summary>
    /// <param name="log">The log.</param>
    /// <param name="message">The fixed text of the event.</param>
    /// <param name="fields">Its values; never an email, a password, a token or a link.</param>
    public static void Info(this ILogger log, string message, params (string Name, object? Value)[] fields) =>
        Write(log, LogLevel.Information, new LogEvent(message, fields));

    /// <summary>Writes something that a person may have to look at.</summary>
    /// <inheritdoc cref="Info" />
    public static void Warn(this ILogger log, string message, params (string Name, object? Value)[] fields) =>
        Write(log, LogLevel.Warning, new LogEvent(message, fields));

    /// <summary>Writes a warning with the error behind it.</summary>
    /// <param name="log">The log.</param>
    /// <param name="error">The error.</param>
    /// <param name="message">The fixed text of the event.</param>
    public static void Warn(this ILogger log, Exception error, string message) =>
        Write(log, LogLevel.Warning, new LogEvent(message, []), error);

    /// <summary>Writes a failure.</summary>
    /// <inheritdoc cref="Info" />
    public static void Fail(this ILogger log, string message, params (string Name, object? Value)[] fields) =>
        Write(log, LogLevel.Error, new LogEvent(message, fields));

    /// <summary>Writes a failure with the error behind it.</summary>
    /// <param name="log">The log.</param>
    /// <param name="error">The error.</param>
    /// <param name="message">The fixed text of the event.</param>
    /// <param name="fields">Its values; never an email, a password, a token or a link.</param>
    public static void Fail(
        this ILogger log,
        Exception error,
        string message,
        params (string Name, object? Value)[] fields
    ) => Write(log, LogLevel.Error, new LogEvent(message, fields), error);

    private static void Write(ILogger log, LogLevel level, LogEvent entry, Exception? error = null) =>
        log.Log(level, default, entry, error, static (written, _) => written.Message);
}
