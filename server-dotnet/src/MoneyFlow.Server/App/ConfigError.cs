namespace MoneyFlow.Server.App;

/// <summary>A setting that stops the start; the message names the setting and never its value.</summary>
/// <param name="message">What is wrong.</param>
/// <param name="cause">The error behind it.</param>
internal sealed class ConfigError(string message, Exception? cause = null) : Exception(message, cause);
