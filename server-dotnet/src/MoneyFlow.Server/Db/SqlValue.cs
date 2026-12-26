using System.Globalization;
using System.Text;
using MoneyFlow.Server.Text;
using Npgsql;
using NpgsqlTypes;

namespace MoneyFlow.Server.Db;

/// <summary>
/// Sends each value as text with no type, so PostgreSQL finds the type from the statement. The SQL of the server is
/// written for that: with a typed value another overload or cast could be chosen.
/// </summary>
internal static class SqlValue
{
    /// <summary>Makes a positional parameter.</summary>
    /// <param name="value">A text, a whole number, a flag, bytes, a list of these, or null.</param>
    /// <returns>The parameter.</returns>
    /// <exception cref="ArgumentException">The value has another type.</exception>
    public static NpgsqlParameter Parameter(object? value) =>
        value is byte[] bytes
            ? new NpgsqlParameter { Value = bytes, NpgsqlDbType = NpgsqlDbType.Bytea }
            : new NpgsqlParameter { Value = Text(value) ?? (object)DBNull.Value, NpgsqlDbType = NpgsqlDbType.Unknown };

    private static string? Text(object? value) =>
        value switch
        {
            null => null,
            string text => WebText.WellFormed(text),
            long or int => ((IFormattable)value).ToString(null, CultureInfo.InvariantCulture),
            bool flag => flag ? "true" : "false",
            IEnumerable<string?> texts => ArrayLiteral(texts),
            IEnumerable<long> numbers => ArrayLiteral(
                numbers.Select(number => number.ToString(CultureInfo.InvariantCulture))
            ),
            IEnumerable<long?> numbers => ArrayLiteral(
                numbers.Select(number => number?.ToString(CultureInfo.InvariantCulture))
            ),
            IEnumerable<bool> flags => ArrayLiteral(flags.Select(flag => flag ? "true" : "false")),
            _ => throw new ArgumentException($"no SQL form for a value of type {value.GetType().Name}", nameof(value)),
        };

    private static string ArrayLiteral(IEnumerable<string?> items)
    {
        var literal = new StringBuilder("{");
        foreach (var item in items)
        {
            if (literal.Length > 1)
            {
                literal.Append(',');
            }

            AppendItem(literal, item);
        }

        return literal.Append('}').ToString();
    }

    private static void AppendItem(StringBuilder literal, string? item)
    {
        if (item is null)
        {
            literal.Append("NULL");

            return;
        }

        var escaped = WebText.WellFormed(item).Replace("\\", "\\\\", StringComparison.Ordinal);
        literal.Append('"').Append(escaped.Replace("\"", "\\\"", StringComparison.Ordinal)).Append('"');
    }
}
