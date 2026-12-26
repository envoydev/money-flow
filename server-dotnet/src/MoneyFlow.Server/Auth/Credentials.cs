using System.Text.RegularExpressions;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Auth;

/// <summary>The rules for a user name and a password.</summary>
internal static partial class Credentials
{
    public const int MinPassword = 12;
    public const int MaxPassword = 256;

    /// <summary>Gives the stored form of a typed user name.</summary>
    /// <param name="raw">The name as typed.</param>
    /// <returns>The name with no outer white space, in lower case.</returns>
    public static string NormalizeUsername(string raw) => WebText.Lower(WebText.Trim(raw));

    /// <summary>Tells whether a normalized name can be a user name.</summary>
    /// <param name="username">The normalized name.</param>
    /// <returns>True for 3 to 32 of a-z, 0-9, dot, underscore and hyphen.</returns>
    public static bool IsUsername(string username) => UsernamePattern().IsMatch(username);

    /// <summary>Checks a new password before its slow hash.</summary>
    /// <param name="password">The password.</param>
    /// <exception cref="ApiError">It is too short, or longer than a login takes.</exception>
    public static void CheckNewPassword(string password)
    {
        if (password.Length < MinPassword)
        {
            throw new ApiError(
                StatusCodes.Status400BadRequest,
                ErrorCode.ValidationFailed,
                $"The new password must have at least {MinPassword} characters."
            )
            {
                Reason = Reason.PasswordTooShort,
                Params = new Dictionary<string, long>(StringComparer.Ordinal) { ["min"] = MinPassword },
            };
        }

        if (password.Length > MaxPassword)
        {
            throw ApiError.Invalid(
                Reason.RequestInvalid,
                $"The new password must have at most {MaxPassword} characters."
            );
        }
    }

    [GeneratedRegex(@"\A[a-z0-9._-]{3,32}\z", RegexOptions.CultureInvariant)]
    private static partial Regex UsernamePattern();
}
