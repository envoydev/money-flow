namespace MoneyFlow.Server.Auth;

/// <summary>Who sends the request. A route takes it as a parameter, and every query uses its user.</summary>
/// <param name="User">The user of the session.</param>
/// <param name="SessionId">The session.</param>
internal sealed record SignedIn(AuthUser User, long SessionId)
{
    public long UserId => User.Id;

    /// <summary>Lets a route take the user as a parameter.</summary>
    /// <param name="context">The request.</param>
    /// <returns>The user that the guard found.</returns>
    /// <exception cref="InvalidOperationException">The route is open, so there is no user.</exception>
    public static ValueTask<SignedIn?> BindAsync(HttpContext context) =>
        ValueTask.FromResult(
            context.Features.Get<SignedIn>()
                ?? throw new InvalidOperationException("route reached without the auth guard")
        )!;
}
