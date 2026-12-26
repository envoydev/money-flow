namespace MoneyFlow.Server.Logging;

/// <summary>One event of the log.</summary>
/// <param name="Message">Its fixed text.</param>
/// <param name="Fields">Its values by name, in the order they are written.</param>
internal sealed record LogEvent(string Message, IReadOnlyList<(string Name, object? Value)> Fields);
