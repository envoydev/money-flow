using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>An invented user.</summary>
internal sealed record TestUser(long Id, string Username, string Password);

/// <summary>Makes invented users.</summary>
internal static class TestUsers
{
    public const string Password = "test password long enough";

    private static readonly ScryptCost Cheap = new(10, 8, 1);

    /// <summary>Adds a user that can sign in.</summary>
    /// <param name="database">The test database.</param>
    /// <param name="username">The name.</param>
    /// <returns>The user.</returns>
    public static async Task<TestUser> AddAsync(ISqlSession database, string username)
    {
        var ids = await database.QueryAsync(
            "INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2) RETURNING id",
            row => row.Number("id"),
            username,
            PasswordHash.Hash(Password, Cheap)
        );

        return new TestUser(ids[0], username, Password);
    }
}
