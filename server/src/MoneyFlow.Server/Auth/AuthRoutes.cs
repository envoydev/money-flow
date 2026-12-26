using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Auth;

/// <summary>Login, logout, who is signed in, and a new password.</summary>
/// <param name="log">The log.</param>
/// <param name="database">The database.</param>
/// <param name="sessions">The sessions.</param>
/// <param name="passwords">Computes the hashes.</param>
/// <param name="current">Checks the current password.</param>
/// <param name="limits">The counts of the tries.</param>
internal sealed class AuthRoutes(
    ILogger<AuthRoutes> log,
    Database database,
    SessionStore sessions,
    PasswordWork passwords,
    CurrentPassword current,
    PasswordLimits limits
) : IRoutes
{
    private const int MaxTypedUsername = 64;

    private static readonly TextLength TypedPassword = new(1, Credentials.MaxPassword);

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapPost("/api/auth/login", LoginAsync).AllowAnyone();
        routes.MapRead("/api/auth/me", ShowUserAsync);
        routes.MapPost("/api/auth/logout", LogoutAsync);
        routes.MapPut("/api/auth/password", ChangePasswordAsync);
    }

    private async Task<IResult> LoginAsync(HttpContext context, RequestInput input)
    {
        var fields = input.Fields("username", "password");
        var username = Credentials.NormalizeUsername(fields.Text("username", new TextLength(1, MaxTypedUsername)));
        var password = fields.Text("password", TypedPassword);
        limits.Login.Count(context.Response, $"{PasswordLimits.AddressOf(context)}|{username}");
        var found = await sessions.FindLoginUserAsync(username);
        if (!await passwords.VerifyAsync(found?.PasswordHash ?? PasswordWork.NoPassword, password) || found is null)
        {
            throw LoginFailed(found is null ? "unknown_user" : "bad_password");
        }

        await sessions.DeleteExpiredAsync(found.User.Id);
        var issued = await sessions.CreateAsync(found) ?? throw LoginFailed("password_changed");
        SessionCookies.SetSession(context.Response, issued.Token);
        SessionCookies.SetXsrf(context.Response, issued.Xsrf);
        log.Info("login succeeded", ("userId", found.User.Id));

        return ApiAnswer.Ok(new UserAnswer(found.User));
    }

    private async Task<IResult> ShowUserAsync(HttpContext context, SignedIn who)
    {
        if (SessionCookies.ReadXsrf(context.Request) is null)
        {
            SessionCookies.SetXsrf(context.Response, await sessions.ReplaceXsrfAsync(who.SessionId));
            log.Info("xsrf token re-issued", ("userId", who.UserId));
        }

        return ApiAnswer.Ok(new UserAnswer(who.User));
    }

    private async Task<IResult> LogoutAsync(HttpContext context, SignedIn who)
    {
        await sessions.DeleteAsync(who.SessionId);
        SessionCookies.Clear(context.Response);
        log.Info("logout", ("userId", who.UserId));

        return ApiAnswer.NoContent();
    }

    private async Task<IResult> ChangePasswordAsync(HttpContext context, SignedIn who, RequestInput input)
    {
        var fields = input.Fields("currentPassword", "newPassword");
        var typed = fields.Text("currentPassword", TypedPassword);
        var chosen = fields.Text("newPassword");
        current.CountTry(context.Response, who.UserId);
        Credentials.CheckNewPassword(chosen);
        var checkedHash = await current.CheckAsync(who.UserId, typed);
        var change = new PasswordChange(who.UserId, await passwords.HashAsync(chosen), who.SessionId);
        var ended = await database.InTransactionAsync(async session =>
        {
            await CurrentPassword.LockUserAsync(session, who.UserId, checkedHash);

            return await PasswordStore.ReplaceAsync(session, change);
        });
        log.Info("password changed", ("userId", who.UserId), ("endedSessions", ended));

        return ApiAnswer.NoContent();
    }

    /// <summary>The log says why; the answer does not, so nobody learns which user names exist.</summary>
    private ApiError LoginFailed(string reason)
    {
        log.Warn("login failed", ("reason", reason));

        return new ApiError(
            StatusCodes.Status401Unauthorized,
            ErrorCode.InvalidCredentials,
            "The username or password is wrong."
        );
    }

    private sealed record UserAnswer(AuthUser User);
}
