using System.Text.RegularExpressions;
using MoneyFlow.Server.Mail;

namespace MoneyFlow.Server.App;

/// <summary>The mail server of the user.</summary>
internal sealed record SmtpConfig(string Host, int Port, string User, string Password);

/// <summary>What a mail needs: the server, the sender and the address of the app for its links.</summary>
internal sealed record MailSetup(SmtpConfig Smtp, string From, string AppUrl);

/// <summary>
/// The mail settings. Unlike the other ones, a missing or a wrong one never stops the start: the app runs without
/// mail.
/// </summary>
/// <param name="Setup">The settings, or null when one of them is missing or wrong.</param>
/// <param name="MissingKeys">The names of the missing or wrong settings, never a value.</param>
internal sealed partial record MailConfig(MailSetup? Setup, IReadOnlyList<string> MissingKeys)
{
    /// <summary>Reads the six mail settings.</summary>
    /// <param name="settings">The environment.</param>
    /// <returns>The mail setup, or the names of the settings that keep mail off.</returns>
    public static MailConfig Parse(Settings settings)
    {
        var host = settings.Text("SMTP_HOST");
        var port = Settings.PortNumber(settings.Text("SMTP_PORT") ?? string.Empty);
        var user = settings.Text("SMTP_USER");
        var password = settings.Text("SMTP_PASSWORD");
        var from = Sender(settings.Text("MAIL_FROM") ?? string.Empty);
        var appUrl = AppOrigin(settings.Text("APP_URL") ?? string.Empty);
        if (host is not null && port is not null && user is not null && password is not null)
        {
            if (from is not null && appUrl is not null)
            {
                return new MailConfig(
                    new MailSetup(new SmtpConfig(host, port.Value, user, password), from, appUrl),
                    []
                );
            }
        }

        (string Key, object? Value)[] read =
        [
            ("SMTP_HOST", host),
            ("SMTP_PORT", port),
            ("SMTP_USER", user),
            ("SMTP_PASSWORD", password),
            ("MAIL_FROM", from),
            ("APP_URL", appUrl),
        ];

        return new MailConfig(null, [.. read.Where(setting => setting.Value is null).Select(setting => setting.Key)]);
    }

    /// <summary>Checks `address` or `Name &lt;address&gt;`, on one line.</summary>
    private static string? Sender(string raw)
    {
        var named = NamedSender().Match(raw);
        var address = named.Success ? named.Groups[1].Value : raw;

        return EmailAddress.IsValid(address) ? raw : null;
    }

    /// <summary>Reads the address of the app alone, because every link in a mail is built on it.</summary>
    private static string? AppOrigin(string raw)
    {
        if (raw.AsSpan().ContainsAny('?', '#', '@') || !Uri.TryCreate(raw, UriKind.Absolute, out var url))
        {
            return null;
        }

        if (url.Scheme != Uri.UriSchemeHttps || url.AbsolutePath != "/")
        {
            return null;
        }

        var host = url.HostNameType == UriHostNameType.IPv6 ? url.Host : url.IdnHost.ToLowerInvariant();

        return url.IsDefaultPort ? $"https://{host}" : $"https://{host}:{url.Port}";
    }

    [GeneratedRegex(@"\A[^<>\r\n]*<([^<>]+)>\z", RegexOptions.CultureInvariant)]
    private static partial Regex NamedSender();
}
