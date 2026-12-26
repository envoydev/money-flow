using MoneyFlow.Server.Auth;

namespace MoneyFlow.Server.Commands;

/// <summary>`user:password`: sets a new password, which ends every session and removes the email of the user.</summary>
internal static class UserPasswordCommand
{
    public const string Name = "user:password";

    /// <summary>Runs the command.</summary>
    /// <param name="args">The user name.</param>
    /// <param name="tools">What the command works with.</param>
    /// <param name="ask">Asks one question.</param>
    /// <returns>The exit code: 0 when the password changed.</returns>
    public static async Task<int> RunAsync(string[] args, CommandTools tools, Func<string, string> ask)
    {
        var username = Credentials.NormalizeUsername(args.FirstOrDefault() ?? string.Empty);
        if (args.Length != 1 || !Credentials.IsUsername(username))
        {
            tools.Err($"usage: money-flow {Name} <username>");

            return 1;
        }

        if (await new SessionStore(tools.Database).FindLoginUserAsync(username) is not { } found)
        {
            tools.Err($"no user {username}");

            return 1;
        }

        if (NewPasswordPrompt.AskTwice(tools, ask) is not { } password)
        {
            return 1;
        }

        await ChangeAsync(tools, found.User, PasswordHash.Hash(password, ScryptCost.Owasp));

        return 0;
    }

    private static async Task ChangeAsync(CommandTools tools, AuthUser user, string hash)
    {
        var (ended, emails) = await tools.Database.InTransactionAsync(async session =>
            (
                await PasswordStore.ReplaceAsync(session, new PasswordChange(user.Id, hash, KeptSessionId: null)),
                await session.ExecuteAsync("DELETE FROM user_emails WHERE user_id = $1", user.Id)
            )
        );
        tools.Out($"password of {user.Username} changed, {ended} sessions ended");
        if (emails > 0)
        {
            tools.Out($"the email of {user.Username} is removed, save it again in Settings");
        }
    }
}
