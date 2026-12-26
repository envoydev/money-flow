using System.Diagnostics.CodeAnalysis;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Account;

/// <summary>A link that sets a new password, or why there is none.</summary>
/// <param name="Link">The link.</param>
/// <param name="Refusal">The reason for the log.</param>
internal sealed record NewReset(ResetLink? Link, string? Refusal)
{
    [MemberNotNullWhen(true, nameof(Link))]
    public bool IsMade => Link is not null;
}

/// <summary>A link that sets a new password.</summary>
/// <param name="UserId">Its user.</param>
/// <param name="Email">The stored address, which is the one to write to, not the typed one.</param>
/// <param name="Token">Its token.</param>
internal sealed record ResetLink(long UserId, string Email, string Token);

/// <summary>The links that set a new password, in the database.</summary>
/// <param name="database">The database.</param>
internal sealed class ResetStore(Database database)
{
    private const int ResetSeconds = 30 * 60;

    /// <summary>So nobody can flood the mailbox of a user from many addresses.</summary>
    private const int MaxWorkingLinks = 3;

    /// <summary>Makes a link for the user of an email.</summary>
    /// <param name="typedEmail">The email as typed.</param>
    /// <returns>The link, or why there is none.</returns>
    public Task<NewReset> CreateAsync(string typedEmail) =>
        database.InTransactionAsync(async session =>
        {
            if (await LockOwnerAsync(session, typedEmail) is not { } owner)
            {
                return new NewReset(null, "unknown_email");
            }

            await session.ExecuteAsync(
                "DELETE FROM password_resets WHERE email_id = $1 AND expires_at <= now()",
                owner.EmailId
            );
            var working = await session.QueryAsync(
                "SELECT count(*) AS n FROM password_resets WHERE email_id = $1",
                row => row.Number("n"),
                owner.EmailId
            );
            if (working[0] >= MaxWorkingLinks)
            {
                return new NewReset(null, "too_many_links");
            }

            var token = SessionStore.NewToken();
            await session.ExecuteAsync(
                """
                INSERT INTO password_resets (email_id, token_hash, expires_at)
                VALUES ($1, $2, now() + make_interval(secs => $3))
                """,
                owner.EmailId,
                SessionStore.HashOf(token),
                ResetSeconds
            );

            return new NewReset(new ResetLink(owner.UserId, owner.Email, token), null);
        });

    /// <summary>Removes a link.</summary>
    /// <param name="token">Its token.</param>
    /// <returns>A task that ends when it is gone.</returns>
    public Task DeleteAsync(string token) =>
        database.ExecuteAsync("DELETE FROM password_resets WHERE token_hash = $1", SessionStore.HashOf(token));

    /// <summary>Finds the user of a link that works.</summary>
    /// <param name="token">Its token.</param>
    /// <returns>The user, or null.</returns>
    public async Task<long?> FindUserAsync(string token)
    {
        var users = await database.QueryAsync(
            """
            SELECT e.user_id
              FROM password_resets AS r
              JOIN user_emails AS e ON e.id = r.email_id
             WHERE r.token_hash = $1 AND r.expires_at > now()
            """,
            row => row.Number("user_id"),
            SessionStore.HashOf(token)
        );

        return users.Count == 0 ? null : users[0];
    }

    /// <summary>Uses a link: sets the password and ends every session of the user.</summary>
    /// <param name="userId">The user that <see cref="FindUserAsync" /> found.</param>
    /// <param name="token">The token of the link.</param>
    /// <param name="newHash">The hash of the new password.</param>
    /// <returns>False when the link was used, or ended, since it was found.</returns>
    public Task<bool> UseAsync(long userId, string token, string newHash) =>
        database.InTransactionAsync(async session =>
        {
            await session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", userId);
            var used = await session.ExecuteAsync(
                "DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now()",
                SessionStore.HashOf(token)
            );
            if (used != 1)
            {
                return false;
            }

            await PasswordStore.ReplaceAsync(session, new PasswordChange(userId, newHash, KeptSessionId: null));

            return true;
        });

    private static async Task<Owner?> LockOwnerAsync(ISqlSession session, string typedEmail)
    {
        var users = await session.QueryAsync(
            """
            SELECT u.id
              FROM users AS u
              JOIN user_emails AS e ON e.user_id = u.id
             WHERE lower(e.email) = lower($1) AND e.confirmed_at IS NOT NULL
               FOR UPDATE OF u
            """,
            row => row.Number("id"),
            typedEmail
        );
        if (users.Count == 0)
        {
            return null;
        }

        // The email can be gone by the time the lock is held, so it is read again under it.
        var stored = await session.QueryAsync(
            """
            SELECT id, email FROM user_emails
             WHERE user_id = $1 AND lower(email) = lower($2) AND confirmed_at IS NOT NULL
            """,
            row => new Owner(users[0], row.Number("id"), row.Text("email")),
            users[0],
            typedEmail
        );

        return stored.SingleOrDefault();
    }

    private sealed record Owner(long UserId, long EmailId, string Email);
}
