using System.Text.RegularExpressions;

namespace MoneyFlow.Server.Mail;

/// <summary>The rule for an email address.</summary>
internal static partial class EmailAddress
{
    public const int MaxLength = 254;

    /// <summary>Tells whether a text is an email address with a dot in its domain.</summary>
    /// <param name="value">The text.</param>
    /// <returns>True when a mail can be sent to it.</returns>
    public static bool IsValid(string value) => value.Length <= MaxLength && Pattern().IsMatch(value);

    /// <summary>The pattern of an email input of a browser, with one dot or more in the domain.</summary>
    [GeneratedRegex(
        @"\A[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+\z",
        RegexOptions.CultureInvariant
    )]
    private static partial Regex Pattern();
}
