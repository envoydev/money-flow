using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using Npgsql;

namespace MoneyFlow.Server.Commands;

/// <summary>`user:add`: adds a user with a password typed on the terminal.</summary>
internal static class UserAddCommand
{
    public const string Name = "user:add";

    /// <summary>Runs the command.</summary>
    /// <param name="args">The user name.</param>
    /// <param name="tools">What the command works with.</param>
    /// <param name="ask">Asks one question.</param>
    /// <returns>The exit code: 0 when the user was added.</returns>
    public static async Task<int> RunAsync(string[] args, CommandTools tools, Func<string, string> ask)
    {
        var username = Credentials.NormalizeUsername(args.FirstOrDefault() ?? string.Empty);
        if (args.Length != 1 || !Credentials.IsUsername(username))
        {
            tools.Err($"usage: money-flow {Name} <username> (3-32 of a-z, 0-9, ., _, -)");

            return 1;
        }

        if (NewPasswordPrompt.AskTwice(tools, ask) is not { } password)
        {
            return 1;
        }

        if (!await AddAsync(tools.Database, username, PasswordHash.Hash(password, ScryptCost.Owasp)))
        {
            tools.Err("username taken");

            return 1;
        }

        var users = await tools.Database.QueryAsync("SELECT count(*) AS count FROM users", row => row.Number("count"));
        tools.Out($"user {username} created ({users[0]} users)");

        return 0;
    }

    private static async Task<bool> AddAsync(Database database, string username, string hash)
    {
        try
        {
            await database.ExecuteAsync(
                "INSERT INTO users (name, username, password_hash) VALUES ($1, $1, $2)",
                username,
                hash
            );

            return true;
        }
        catch (PostgresException error) when (error.IsNotUnique())
        {
            return false;
        }
    }
}
