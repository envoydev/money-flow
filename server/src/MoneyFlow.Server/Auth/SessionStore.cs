using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Auth;

/// <summary>A user as the API shows them.</summary>
internal sealed record AuthUser(long Id, string Username, string Name);

/// <summary>A user with the stored hash of their password.</summary>
internal sealed record LoginUser(AuthUser User, string PasswordHash);

/// <summary>A session that has not ended.</summary>
internal sealed record ActiveSession(long Id, AuthUser User, byte[] XsrfHash, bool RenewDue);

/// <summary>The two tokens of a new session; the database holds only their hashes.</summary>
internal sealed record IssuedSession(string Token, string Xsrf);

/// <summary>The sessions and the passwords in the database.</summary>
/// <param name="database">The database.</param>
internal sealed class SessionStore(Database database)
{
    public const int SessionSeconds = 30 * 24 * 60 * 60;

    /// <summary>A used session slides back to its full time at most once a day, not on every request.</summary>
    private const int RenewAfterSeconds = 24 * 60 * 60;

    private const int TokenBytes = 32;

    /// <summary>Hashes a token as the database holds it.</summary>
    /// <param name="token">The token.</param>
    /// <returns>Its SHA-256 hash.</returns>
    public static byte[] HashOf(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    /// <summary>Makes a token that nobody can guess.</summary>
    /// <returns>32 random bytes in base64url.</returns>
    public static string NewToken() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(TokenBytes));

    /// <summary>Finds a user for a login.</summary>
    /// <param name="username">The normalized name.</param>
    /// <returns>The user, or null.</returns>
    public async Task<LoginUser?> FindLoginUserAsync(string username)
    {
        var users = await database.QueryAsync(
            "SELECT id, username, name, password_hash FROM users WHERE username = $1",
            row => new LoginUser(UserOf(row), row.Text("password_hash")),
            username
        );

        return users.SingleOrDefault();
    }

    /// <summary>Removes the sessions of a user that have ended.</summary>
    /// <param name="userId">The user.</param>
    /// <returns>A task that ends when they are gone.</returns>
    public Task DeleteExpiredAsync(long userId) =>
        database.ExecuteAsync("DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()", userId);

    /// <summary>Starts a session. The lock waits for a password change in progress.</summary>
    /// <param name="user">The user with the hash that was checked.</param>
    /// <returns>The session, or null when the password changed after it was checked.</returns>
    public async Task<IssuedSession?> CreateAsync(LoginUser user)
    {
        var issued = new IssuedSession(NewToken(), NewToken());
        var added = await database.ExecuteAsync(
            """
            INSERT INTO sessions (user_id, token_hash, xsrf_hash, expires_at)
            SELECT id, $3, $4, now() + make_interval(secs => $5)
              FROM users WHERE id = $1 AND password_hash = $2 FOR SHARE
            """,
            user.User.Id,
            user.PasswordHash,
            HashOf(issued.Token),
            HashOf(issued.Xsrf),
            SessionSeconds
        );

        return added == 1 ? issued : null;
    }

    /// <summary>Finds the session of a token.</summary>
    /// <param name="token">The token of the cookie.</param>
    /// <returns>The session, or null when there is none or it has ended.</returns>
    public async Task<ActiveSession?> FindActiveAsync(string token)
    {
        var sessions = await database.QueryAsync(
            """
            SELECT s.id AS session_id, s.xsrf_hash,
                   s.expires_at < now() + make_interval(secs => $2) AS renew_due,
                   u.id, u.username, u.name
              FROM sessions AS s
              JOIN users AS u ON u.id = s.user_id
             WHERE s.token_hash = $1 AND s.expires_at > now()
            """,
            row => new ActiveSession(
                row.Number("session_id"),
                UserOf(row),
                row.Bytes("xsrf_hash"),
                row.Flag("renew_due")
            ),
            HashOf(token),
            SessionSeconds - RenewAfterSeconds
        );

        return sessions.SingleOrDefault();
    }

    /// <summary>Gives a session its full time again.</summary>
    /// <param name="sessionId">The session.</param>
    /// <returns>A task that ends when it is stored.</returns>
    public Task RenewAsync(long sessionId) =>
        database.ExecuteAsync(
            "UPDATE sessions SET expires_at = now() + make_interval(secs => $2) WHERE id = $1",
            sessionId,
            SessionSeconds
        );

    /// <summary>Gives a session a new XSRF token; the old one ends.</summary>
    /// <param name="sessionId">The session.</param>
    /// <returns>The new token.</returns>
    public async Task<string> ReplaceXsrfAsync(long sessionId)
    {
        var xsrf = NewToken();
        await database.ExecuteAsync("UPDATE sessions SET xsrf_hash = $2 WHERE id = $1", sessionId, HashOf(xsrf));

        return xsrf;
    }

    /// <summary>Ends a session.</summary>
    /// <param name="sessionId">The session.</param>
    /// <returns>A task that ends when it is gone.</returns>
    public Task DeleteAsync(long sessionId) => database.ExecuteAsync("DELETE FROM sessions WHERE id = $1", sessionId);

    private static AuthUser UserOf(SqlRow row) => new(row.Number("id"), row.Text("username"), row.Text("name"));
}
