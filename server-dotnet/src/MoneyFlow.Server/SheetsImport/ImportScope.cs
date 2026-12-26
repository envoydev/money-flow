using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>The transaction and the user of one import. Every statement gets the user as `$1`.</summary>
/// <param name="Session">The transaction.</param>
/// <param name="UserId">The user.</param>
internal sealed record ImportScope(ISqlSession Session, long UserId)
{
    /// <summary>Runs a query.</summary>
    /// <typeparam name="T">What one row becomes.</typeparam>
    /// <param name="sql">The statement.</param>
    /// <param name="map">Maps one row.</param>
    /// <param name="values">The parameters from `$2` on.</param>
    /// <returns>The rows.</returns>
    public Task<IReadOnlyList<T>> QueryAsync<T>(string sql, Func<SqlRow, T> map, params object?[] values) =>
        Session.QueryAsync(sql, map, [UserId, .. values]);

    /// <summary>Runs a statement for its effect.</summary>
    /// <param name="sql">The statement.</param>
    /// <param name="values">The parameters from `$2` on.</param>
    /// <returns>The number of rows it changed.</returns>
    public Task<int> ExecuteAsync(string sql, params object?[] values) =>
        Session.ExecuteAsync(sql, [UserId, .. values]);
}

/// <summary>Finds what an earlier step of the import saved.</summary>
internal static class Tracked
{
    /// <summary>Finds a value that must be there.</summary>
    /// <typeparam name="TKey">The key.</typeparam>
    /// <param name="saved">What the step saved.</param>
    /// <param name="key">The key.</param>
    /// <param name="what">What it is, for the error.</param>
    /// <returns>The id.</returns>
    /// <exception cref="InvalidOperationException">The step did not save it.</exception>
    public static long Find<TKey>(IReadOnlyDictionary<TKey, long> saved, TKey key, string what) =>
        saved.TryGetValue(key, out var id) ? id : throw new InvalidOperationException($"import lost track of {what}");
}
