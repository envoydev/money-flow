using Npgsql;

namespace MoneyFlow.Server.Db;

/// <summary>Names the rules of the database that a statement broke.</summary>
internal static class SqlViolations
{
    private const string StorageOfRecord = "records_storage_fkey";

    /// <summary>Tells whether a unique index refused the row.</summary>
    /// <param name="error">The error.</param>
    /// <returns>True when it did.</returns>
    public static bool IsNotUnique(this PostgresException error) =>
        error.SqlState == PostgresErrorCodes.UniqueViolation;

    /// <summary>Tells whether the row names another one that does not exist.</summary>
    /// <param name="error">The error.</param>
    /// <returns>True when it does.</returns>
    public static bool IsUnknownReference(this PostgresException error) =>
        error.SqlState == PostgresErrorCodes.ForeignKeyViolation;

    /// <summary>Tells whether a record names an account that the user does not have.</summary>
    /// <param name="error">The error.</param>
    /// <returns>True when it does.</returns>
    public static bool IsUnknownStorage(this PostgresException error) =>
        error.IsUnknownReference() && error.ConstraintName == StorageOfRecord;

    /// <summary>Tells whether other rows still name the row.</summary>
    /// <param name="error">The error.</param>
    /// <returns>True when they do.</returns>
    public static bool IsStillUsed(this PostgresException error) =>
        error.SqlState == PostgresErrorCodes.RestrictViolation;
}
