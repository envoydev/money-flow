using MoneyFlow.Server.App;
using Npgsql;

namespace MoneyFlow.Server.Db;

/// <summary>The connections to PostgreSQL.</summary>
internal sealed class Database : ISqlSession, IAsyncDisposable
{
    private const int MaxConnections = 10;
    private const int ConnectSeconds = 5;
    private static readonly TimeSpan TrustedIdleTime = TimeSpan.FromSeconds(1);

    private readonly Action<Exception> _onBrokenIdleConnection;
    private readonly TimeProvider _time;
    private readonly NpgsqlDataSource _source;
    private long _lastUse;

    /// <summary>Opens no connection yet.</summary>
    /// <param name="config">Where the database is.</param>
    /// <param name="time">The clock.</param>
    /// <param name="onBrokenIdleConnection">Hears of a connection that broke while no request held it.</param>
    public Database(DatabaseConfig config, TimeProvider time, Action<Exception> onBrokenIdleConnection)
    {
        _onBrokenIdleConnection = onBrokenIdleConnection;
        _time = time;
        _source = NpgsqlDataSource.Create(ConnectionString(config));
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<T>> QueryAsync<T>(string sql, Func<SqlRow, T> map, params object?[] values)
    {
        await using var connection = await OpenAsync();

        return await new SqlConnectionSession(connection).QueryAsync(sql, map, values);
    }

    /// <inheritdoc />
    public async Task<int> ExecuteAsync(string sql, params object?[] values)
    {
        await using var connection = await OpenAsync();

        return await new SqlConnectionSession(connection).ExecuteAsync(sql, values);
    }

    /// <summary>Runs work on one connection with no transaction around it, for a lock that outlives one.</summary>
    /// <typeparam name="T">What the work answers.</typeparam>
    /// <param name="work">The work.</param>
    /// <returns>Its answer.</returns>
    public async Task<T> OnOneConnectionAsync<T>(Func<ISqlSession, Task<T>> work)
    {
        await using var connection = await OpenAsync();

        return await work(new SqlConnectionSession(connection));
    }

    /// <summary>Runs work in one transaction, which keeps nothing when the work fails.</summary>
    /// <typeparam name="T">What the work answers.</typeparam>
    /// <param name="work">The work.</param>
    /// <param name="keeps">Tells from the answer whether the work is kept; with none it always is.</param>
    /// <returns>Its answer, after the commit or the rollback.</returns>
    public Task<T> InTransactionAsync<T>(Func<ISqlSession, Task<T>> work, Func<T, bool>? keeps = null) =>
        OnOneConnectionAsync(session => SqlTransaction.RunAsync(session, () => work(session), keeps));

    /// <inheritdoc cref="InTransactionAsync{T}" />
    public Task InTransactionAsync(Func<ISqlSession, Task> work) =>
        InTransactionAsync(async session =>
        {
            await work(session);

            return true;
        });

    /// <inheritdoc />
    public ValueTask DisposeAsync() => _source.DisposeAsync();

    private static string ConnectionString(DatabaseConfig config) =>
        new NpgsqlConnectionStringBuilder
        {
            Host = config.Host,
            Port = config.Port,
            Database = config.Database,
            Username = config.User,
            Password = config.Password,
            MaxPoolSize = MaxConnections,
            Timeout = ConnectSeconds,
            // Without this Npgsql looks for a Kerberos library, which the image does not have.
            GssEncryptionMode = GssEncryptionMode.Disable,
        }.ConnectionString;

    /// <summary>
    /// Opens a connection that answers. The pool does not notice that PostgreSQL ended an idle connection, for example
    /// at its restart, so after a quiet time each one is tried first and a dead one is replaced.
    /// </summary>
    private async Task<NpgsqlConnection> OpenAsync()
    {
        while (true)
        {
            var connection = await _source.OpenConnectionAsync();
            if (await AnswersAsync(connection))
            {
                Volatile.Write(ref _lastUse, _time.GetTimestamp());

                return connection;
            }

            await connection.DisposeAsync();
        }
    }

    private async Task<bool> AnswersAsync(NpgsqlConnection connection)
    {
        var lastUse = Volatile.Read(ref _lastUse);
        if (lastUse == 0 || _time.GetElapsedTime(lastUse) < TrustedIdleTime)
        {
            return true;
        }

        try
        {
            await new SqlConnectionSession(connection).ExecuteAsync("SELECT 1");

            return true;
        }
        catch (NpgsqlException error) when (connection.FullState.HasFlag(System.Data.ConnectionState.Broken))
        {
            _onBrokenIdleConnection(error);
            // The other idle connections ended with this one.
            _source.Clear();

            return false;
        }
    }
}
