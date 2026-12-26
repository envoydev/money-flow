using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Account;

/// <summary>The confirmed email of a user and the one that waits for its link.</summary>
internal sealed record Emails(string? Confirmed, string? Waiting);

/// <summary>The emails in the database.</summary>
/// <param name="database">The database.</param>
internal sealed class EmailStore(Database database)
{
    private const int ConfirmSeconds = 24 * 60 * 60;

    /// <summary>Reads the emails of a user.</summary>
    /// <param name="userId">The user.</param>
    /// <returns>The emails.</returns>
    public async Task<Emails> ReadAsync(long userId)
    {
        var rows = await database.QueryAsync(
            "SELECT email, confirmed_at IS NOT NULL AS confirmed FROM user_emails WHERE user_id = $1",
            row => (Email: row.Text("email"), Confirmed: row.Flag("confirmed")),
            userId
        );

        return new Emails(
            rows.FirstOrDefault(row => row.Confirmed).Email,
            rows.FirstOrDefault(row => !row.Confirmed).Email
        );
    }

    /// <summary>Saves an email, which waits until its link is opened.</summary>
    /// <param name="userId">The user.</param>
    /// <param name="checkedHash">The hash of the password that was checked.</param>
    /// <param name="email">The email.</param>
    /// <returns>The token of the link, or null when the email is confirmed already.</returns>
    /// <exception cref="ApiError">Another user has the email, or the password changed.</exception>
    public Task<string?> SaveAsync(long userId, string checkedHash, string email) =>
        database.InTransactionAsync(async session =>
        {
            await CurrentPassword.LockUserAsync(session, userId, checkedHash);
            // Two users who save each other's address at once would lock each other row by row.
            await session.ExecuteAsync("LOCK TABLE user_emails IN SHARE ROW EXCLUSIVE MODE");
            await session.ExecuteAsync("DELETE FROM user_emails WHERE user_id = $1 AND confirmed_at IS NULL", userId);
            var respelled = await session.ExecuteAsync(
                """
                UPDATE user_emails SET email = $2
                 WHERE user_id = $1 AND confirmed_at IS NOT NULL AND lower(email) = lower($2)
                """,
                userId,
                email
            );

            return respelled == 1 ? null : await AddWaitingAsync(session, userId, email);
        });

    /// <summary>
    /// Confirms the waiting email. It works only for the user who saved it, so a mistyped address cannot be confirmed
    /// by its owner.
    /// </summary>
    /// <param name="userId">The user.</param>
    /// <param name="token">The token of the link.</param>
    /// <returns>False when the link does not work.</returns>
    public Task<bool> ConfirmAsync(long userId, string token) =>
        database.InTransactionAsync(async session =>
        {
            await LockUserAsync(session, userId);
            var waiting = await session.QueryAsync(
                """
                SELECT id FROM user_emails
                 WHERE user_id = $1 AND confirm_hash = $2 AND confirm_expires_at > now()
                """,
                row => row.Number("id"),
                userId,
                SessionStore.HashOf(token)
            );
            if (waiting.Count == 0)
            {
                return false;
            }

            await session.ExecuteAsync(
                "DELETE FROM user_emails WHERE user_id = $1 AND confirmed_at IS NOT NULL",
                userId
            );
            await session.ExecuteAsync(
                """
                UPDATE user_emails
                   SET confirmed_at = now(), confirm_hash = NULL, confirm_expires_at = NULL
                 WHERE id = $1
                """,
                waiting[0]
            );

            return true;
        });

    /// <summary>Removes both emails of a user.</summary>
    /// <param name="userId">The user.</param>
    /// <returns>A task that ends when they are gone.</returns>
    public Task RemoveAsync(long userId) =>
        database.InTransactionAsync(async session =>
        {
            await LockUserAsync(session, userId);
            await session.ExecuteAsync("DELETE FROM user_emails WHERE user_id = $1", userId);
        });

    private static Task<int> LockUserAsync(ISqlSession session, long userId) =>
        session.ExecuteAsync("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", userId);

    private static async Task<string> AddWaitingAsync(ISqlSession session, long userId, string email)
    {
        await session.ExecuteAsync(
            """
            DELETE FROM user_emails
             WHERE lower(email) = lower($1) AND confirmed_at IS NULL AND confirm_expires_at <= now()
            """,
            email
        );
        var token = SessionStore.NewToken();
        // A raised unique violation would write the address to PostgreSQL's own log.
        var added = await session.ExecuteAsync(
            """
            INSERT INTO user_emails (user_id, email, confirm_hash, confirm_expires_at)
            VALUES ($1, $2, $3, now() + make_interval(secs => $4))
            ON CONFLICT (lower(email)) DO NOTHING
            """,
            userId,
            email,
            SessionStore.HashOf(token),
            ConfirmSeconds
        );

        return added == 1 ? token : throw ApiError.Clash(Reason.EmailTaken, "Another user has this email.");
    }
}
