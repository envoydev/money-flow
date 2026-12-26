using System.Text.Json.Serialization;
using MoneyFlow.Server.Http;
using Npgsql;

namespace MoneyFlow.Server.Logging;

/// <summary>The only fields of an error that reach a log: the detail of a PostgreSQL error can hold the refused row.</summary>
internal sealed record LoggedError(
    string Type,
    string Message,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Code,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Constraint,
    string Stack,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] LoggedError? Cause
)
{
    /// <summary>Takes the fields of an error.</summary>
    /// <param name="error">The error.</param>
    /// <returns>What the log may hold of it, the errors behind it included.</returns>
    public static LoggedError Of(Exception error)
    {
        var database = error as PostgresException;
        var cause = (error as ApiError)?.Cause ?? error.InnerException;

        return new LoggedError(
            error.GetType().Name,
            database?.MessageText ?? error.Message,
            database?.SqlState ?? (error as ICodedError)?.Code,
            NameOrNull(database?.ConstraintName),
            error.StackTrace ?? string.Empty,
            cause is null ? null : Of(cause)
        );
    }

    /// <summary>
    /// Says on a terminal what kind of error it is, without its message, which can hold private text.
    /// </summary>
    /// <param name="error">The error.</param>
    /// <returns>The kind, with the code and the constraint of a database error.</returns>
    public static string Label(Exception error)
    {
        if (error is not PostgresException database)
        {
            var name = error.GetType().Name;

            return error is ICodedError coded ? $"{name} {coded.Code}" : name;
        }

        var on = NameOrNull(database.ConstraintName) is { } constraint ? $" on {constraint}" : string.Empty;

        return $"database error {database.SqlState}{on}";
    }

    private static string? NameOrNull(string? name) => string.IsNullOrEmpty(name) ? null : name;
}
