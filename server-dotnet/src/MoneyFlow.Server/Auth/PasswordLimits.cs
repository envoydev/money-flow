using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Auth;

/// <summary>The counts of the tries that a guesser would make.</summary>
/// <param name="time">The clock.</param>
internal sealed class PasswordLimits(TimeProvider time)
{
    /// <summary>Counts by address and user name.</summary>
    public RequestLimit Login { get; } = new(time);

    /// <summary>One count for all routes that ask for the current password, by user.</summary>
    public RequestLimit CurrentPassword { get; } = new(time);

    /// <summary>Counts by address.</summary>
    public RequestLimit Forgot { get; } = new(time);

    /// <summary>Counts by address.</summary>
    public RequestLimit Reset { get; } = new(time);

    /// <summary>Names the address of a caller.</summary>
    /// <param name="context">The request.</param>
    /// <returns>The address.</returns>
    public static string AddressOf(HttpContext context) =>
        context.Connection.RemoteIpAddress?.ToString() ?? string.Empty;
}
