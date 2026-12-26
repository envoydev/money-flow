namespace MoneyFlow.Server.Db;

/// <summary>
/// Runs SQL with positional parameters (`$1`), either on any connection of the pool or inside one transaction.
/// </summary>
internal interface ISqlSession
{
    /// <summary>Runs a query and maps its rows.</summary>
    /// <typeparam name="T">What one row becomes.</typeparam>
    /// <param name="sql">The statement.</param>
    /// <param name="map">Maps one row.</param>
    /// <param name="values">The parameters, `$1` first.</param>
    /// <returns>The rows in the order of the query.</returns>
    Task<IReadOnlyList<T>> QueryAsync<T>(string sql, Func<SqlRow, T> map, params object?[] values);

    /// <summary>Runs a statement for its effect.</summary>
    /// <param name="sql">The statement; with no parameters it can be a whole SQL script.</param>
    /// <param name="values">The parameters, `$1` first.</param>
    /// <returns>The number of rows it changed or answered.</returns>
    Task<int> ExecuteAsync(string sql, params object?[] values);
}
