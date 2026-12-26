using System.Globalization;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Auth;

/// <summary>Checks the current password for the routes that ask for it.</summary>
/// <param name="log">The log.</param>
/// <param name="database">The database.</param>
/// <param name="passwords">Computes the hashes.</param>
/// <param name="limits">The counts of the tries.</param>
internal sealed class CurrentPassword(
    ILogger<CurrentPassword> log,
    Database database,
    PasswordWork passwords,
    PasswordLimits limits
)
{
    /// <summary>Counts one try of a user, before anything of the request is looked at.</summary>
    /// <param name="response">Gets the headers of the limit.</param>
    /// <param name="userId">The user.</param>
    /// <exception cref="ApiError">The user tried too often.</exception>
    public void CountTry(HttpResponse response, long userId) =>
        limits.CurrentPassword.Count(response, userId.ToString(CultureInfo.InvariantCulture));

    /// <summary>Checks a password.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="password">The password they typed.</param>
    /// <returns>The hash that was checked, for <see cref="LockUserAsync" /> in the write that follows.</returns>
    /// <exception cref="ApiError">The password is wrong.</exception>
    public async Task<string> CheckAsync(long userId, string password)
    {
        var hashes = await database.QueryAsync(
            "SELECT password_hash FROM users WHERE id = $1",
            row => row.Text("password_hash"),
            userId
        );
        if (hashes.Count == 0 || !await passwords.VerifyAsync(hashes[0], password))
        {
            log.Warn("wrong current password", ("userId", userId));

            throw Wrong();
        }

        return hashes[0];
    }

    /// <summary>Locks the user, and refuses when the password changed after it was checked.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="checkedHash">The hash that was checked.</param>
    /// <returns>A task that ends when the user is locked.</returns>
    /// <exception cref="ApiError">The password is another one now.</exception>
    public static async Task LockUserAsync(ISqlSession session, long userId, string checkedHash)
    {
        if (!await PasswordStore.LockAsync(session, userId, checkedHash))
        {
            throw Wrong();
        }
    }

    /// <summary>Its code is not `unauthenticated`, which would end the session in the web.</summary>
    private static ApiError Wrong() =>
        new(StatusCodes.Status401Unauthorized, ErrorCode.InvalidCredentials, "The current password is wrong.")
        {
            Reason = Reason.CurrentPasswordWrong,
        };
}
