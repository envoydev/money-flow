using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.Auth;

/// <summary>Stores a new password; each call is a step of a transaction.</summary>
internal static class PasswordStore
{
    /// <summary>Sets the hash and ends the other sessions and the reset links of the user.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="change">The user, the new hash and the session that stays.</param>
    /// <returns>How many sessions ended.</returns>
    public static async Task<int> ReplaceAsync(ISqlSession session, PasswordChange change)
    {
        await session.ExecuteAsync(
            "UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1",
            change.UserId,
            change.NewHash
        );
        await session.ExecuteAsync(
            """
            DELETE FROM password_resets
             WHERE email_id IN (SELECT id FROM user_emails WHERE user_id = $1)
            """,
            change.UserId
        );

        return await session.ExecuteAsync(
            "DELETE FROM sessions WHERE user_id = $1 AND id IS DISTINCT FROM $2",
            change.UserId,
            change.KeptSessionId
        );
    }

    /// <summary>Locks the user while the password is still the one that was checked.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="checkedHash">The hash that was checked.</param>
    /// <returns>True when the password did not change since.</returns>
    public static async Task<bool> LockAsync(ISqlSession session, long userId, string checkedHash)
    {
        var locked = await session.QueryAsync(
            "SELECT 1 AS found FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE",
            row => row.Number("found"),
            userId,
            checkedHash
        );

        return locked.Count == 1;
    }
}

/// <summary>A new password of a user.</summary>
/// <param name="UserId">The user.</param>
/// <param name="NewHash">The new hash.</param>
/// <param name="KeptSessionId">The session that stays; null ends all of them.</param>
internal sealed record PasswordChange(long UserId, string NewHash, long? KeptSessionId);
