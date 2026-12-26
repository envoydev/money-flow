using System.Globalization;
using System.Text.Json;
using Npgsql;

namespace MoneyFlow.Server.Db;

/// <summary>One row of a query, read by column name.</summary>
/// <param name="reader">The reader, on the row.</param>
internal readonly struct SqlRow(NpgsqlDataReader reader)
{
    /// <summary>The largest whole number that the JSON of the API can carry with no loss.</summary>
    public const long MaxNumber = 9_007_199_254_740_991;

    public string Text(string column) => reader.GetString(reader.GetOrdinal(column));

    public string? TextOrNull(string column) => IsNull(column) ? null : Text(column);

    public bool Flag(string column) => reader.GetBoolean(reader.GetOrdinal(column));

    public bool? FlagOrNull(string column) => IsNull(column) ? null : Flag(column);

    public byte[] Bytes(string column) => reader.GetFieldValue<byte[]>(reader.GetOrdinal(column));

    public IReadOnlyList<string> Texts(string column) => reader.GetFieldValue<string[]>(reader.GetOrdinal(column));

    /// <summary>Reads a whole number.</summary>
    /// <param name="column">The column, of any integer type.</param>
    /// <returns>The number.</returns>
    /// <exception cref="OverflowException">The number is past what the API can carry; it is never rounded.</exception>
    public long Number(string column) => Safe(reader.GetInt64(reader.GetOrdinal(column)));

    public long? NumberOrNull(string column) => IsNull(column) ? null : Number(column);

    /// <summary>Reads a `DATE`.</summary>
    /// <param name="column">The column.</param>
    /// <returns>The day as `YYYY-MM-DD`.</returns>
    public string Day(string column) => CivilDay.FromPostgres(reader.GetFieldValue<int>(reader.GetOrdinal(column)));

    public string? DayOrNull(string column) => IsNull(column) ? null : Day(column);

    /// <summary>Reads a `TIMESTAMPTZ`.</summary>
    /// <param name="column">The column.</param>
    /// <returns>The time in UTC with 3 fraction digits, the rest cut off.</returns>
    public string Time(string column) =>
        reader
            .GetFieldValue<DateTime>(reader.GetOrdinal(column))
            .ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    public string? TimeOrNull(string column) => IsNull(column) ? null : Time(column);

    public bool IsNull(string column) => reader.IsDBNull(reader.GetOrdinal(column));

    /// <summary>Reads a list of numbers.</summary>
    /// <param name="column">The name of the column.</param>
    /// <returns>The numbers.</returns>
    public IReadOnlyList<long> Numbers(string column) => reader.GetFieldValue<long[]>(reader.GetOrdinal(column));

    /// <summary>Writes the values of the row as one JSON array, a day as its text.</summary>
    /// <param name="writer">The writer.</param>
    /// <exception cref="NotSupportedException">A column has a type with no JSON form here.</exception>
    public void WriteTo(Utf8JsonWriter writer)
    {
        writer.WriteStartArray();
        for (var column = 0; column < reader.FieldCount; column++)
        {
            WriteValue(writer, column);
        }

        writer.WriteEndArray();
    }

    private void WriteValue(Utf8JsonWriter writer, int column)
    {
        if (reader.IsDBNull(column))
        {
            writer.WriteNullValue();

            return;
        }

        switch (reader.GetDataTypeName(column))
        {
            case "bigint":
            {
                writer.WriteNumberValue(Safe(reader.GetInt64(column)));
                break;
            }

            case "integer"
            or "smallint":
            {
                writer.WriteNumberValue(reader.GetInt32(column));
                break;
            }

            case "boolean":
            {
                writer.WriteBooleanValue(reader.GetBoolean(column));
                break;
            }

            case "date":
            {
                writer.WriteStringValue(CivilDay.FromPostgres(reader.GetFieldValue<int>(column)));
                break;
            }

            case not null when reader.GetFieldType(column) == typeof(string):
            {
                writer.WriteStringValue(reader.GetString(column));
                break;
            }

            default:
            {
                throw new NotSupportedException($"no JSON form for a column of type {reader.GetDataTypeName(column)}");
            }
        }
    }

    private static long Safe(long number) =>
        number is > MaxNumber or < -MaxNumber
            ? throw new OverflowException("int8 value is past the safe integer range")
            : number;
}
