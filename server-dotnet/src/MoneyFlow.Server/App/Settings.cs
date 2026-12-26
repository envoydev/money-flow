using System.Collections;
using System.Globalization;

namespace MoneyFlow.Server.App;

/// <summary>The environment variables of the process; an empty one counts as missing.</summary>
/// <param name="values">The variables by name.</param>
internal sealed class Settings(IReadOnlyDictionary<string, string?> values)
{
    private const int MaxPort = 65535;

    /// <summary>Reads the environment of this process.</summary>
    /// <returns>Its settings.</returns>
    public static Settings FromEnvironment()
    {
        var values = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (DictionaryEntry entry in Environment.GetEnvironmentVariables())
        {
            values[(string)entry.Key] = entry.Value as string;
        }

        return new Settings(values);
    }

    /// <summary>Reads a port number that a text spells in digits alone.</summary>
    /// <param name="raw">The text.</param>
    /// <returns>The port, or null when it is none.</returns>
    public static int? PortNumber(string raw) =>
        raw.Length > 0
        && raw.All(char.IsAsciiDigit)
        && int.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var port)
        && port is >= 1 and <= MaxPort
            ? port
            : null;

    /// <summary>Reads a variable.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>Its value, or null when it is missing or empty.</returns>
    public string? Text(string name) => values.GetValueOrDefault(name) is { Length: > 0 } value ? value : null;

    /// <summary>Reads a variable that must be set.</summary>
    /// <param name="name">Its name.</param>
    /// <returns>Its value.</returns>
    /// <exception cref="ConfigError">It is missing or empty.</exception>
    public string Required(string name) =>
        Text(name) ?? throw new ConfigError($"missing required environment variable {name}");

    /// <summary>Reads a port.</summary>
    /// <param name="name">The name of the variable.</param>
    /// <param name="fallback">The port when it is missing.</param>
    /// <returns>The port.</returns>
    /// <exception cref="ConfigError">The value is no port number.</exception>
    public int Port(string name, int fallback) =>
        Text(name) is not { } raw
            ? fallback
            : PortNumber(raw) ?? throw new ConfigError($"environment variable {name} must be a port number");
}
