using MoneyFlow.Server.Mail;

namespace MoneyFlow.Server.Account;

/// <summary>Where a mail goes, in which language, and the token of its link.</summary>
internal sealed record LinkMail(string To, MailLanguage Language, string AppUrl, string Token);

/// <summary>
/// The two mails with a link. The token stands after `#`, the part of an address that a browser never sends to a
/// server.
/// </summary>
internal static class LinkMails
{
    /// <summary>Writes the mail that confirms an email.</summary>
    /// <param name="link">Its link.</param>
    /// <returns>The mail.</returns>
    public static OutgoingMail Confirm(LinkMail link)
    {
        var url = $"{link.AppUrl}/confirm-email#{link.Token}";

        return link.Language == MailLanguage.Uk
            ? new OutgoingMail(
                link.To,
                "Підтвердьте свою електронну пошту для Money Flow",
                Paragraphs(
                    "Щоб підтвердити цю електронну пошту для Money Flow, увійдіть у застосунок і відкрийте посилання:",
                    url,
                    "Посилання працює один раз. Воно діє 24 години.",
                    "Якщо ви не додавали цю пошту, нічого не робіть."
                )
            )
            : new OutgoingMail(
                link.To,
                "Confirm your email for Money Flow",
                Paragraphs(
                    "To confirm this email for Money Flow, sign in to the app and open this link:",
                    url,
                    "The link works once, for 24 hours.",
                    "If you did not add this email, do nothing."
                )
            );
    }

    /// <summary>Writes the mail that sets a new password.</summary>
    /// <param name="link">Its link.</param>
    /// <returns>The mail.</returns>
    public static OutgoingMail Reset(LinkMail link)
    {
        var url = $"{link.AppUrl}/reset-password#{link.Token}";

        return link.Language == MailLanguage.Uk
            ? new OutgoingMail(
                link.To,
                "Новий пароль для Money Flow",
                Paragraphs(
                    "Щоб задати новий пароль для Money Flow, відкрийте посилання:",
                    url,
                    "Посилання працює один раз. Воно діє 30 хвилин.",
                    "Якщо ви про це не просили, нічого не робіть: ваш пароль не зміниться."
                )
            )
            : new OutgoingMail(
                link.To,
                "Set a new password for Money Flow",
                Paragraphs(
                    "To set a new password for Money Flow, open this link:",
                    url,
                    "The link works once, for 30 minutes.",
                    "If you did not ask for this, do nothing: your password does not change."
                )
            );
    }

    private static string Paragraphs(params ReadOnlySpan<string> paragraphs) => string.Join("\n\n", paragraphs);
}
