using Npgsql;

namespace MoneyFlow.Server.Db;

/// <summary>Runs SQL on one open connection.</summary>
/// <param name="connection">The connection; its owner closes it.</param>
internal sealed class SqlConnectionSession(NpgsqlConnection connection) : ISqlSession
{
    /// <inheritdoc />
    public async Task<IReadOnlyList<T>> QueryAsync<T>(string sql, Func<SqlRow, T> map, params object?[] values)
    {
        await using var command = Command(sql, values);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<T>();
        while (await reader.ReadAsync())
        {
            rows.Add(map(new SqlRow(reader)));
        }

        return rows;
    }

    /// <inheritdoc />
    public async Task<int> ExecuteAsync(string sql, params object?[] values)
    {
        await using var command = Command(sql, values);
        await using var reader = await command.ExecuteReaderAsync();
        var answered = 0;
        while (await reader.ReadAsync())
        {
            answered++;
        }

        return Math.Max(answered, reader.RecordsAffected);
    }

    private NpgsqlCommand Command(string sql, object?[] values)
    {
#pragma warning disable CA2100 // Every value is a parameter; a statement is built from constants alone.
        var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 0 };
#pragma warning restore CA2100
        foreach (var value in values)
        {
            command.Parameters.Add(SqlValue.Parameter(value));
        }

        return command;
    }
}
