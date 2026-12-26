using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Mail;

/// <summary>A plain text mail to one address.</summary>
internal sealed record OutgoingMail(string To, string Subject, string Text);

/// <summary>Sends a mail.</summary>
internal interface IMailSender
{
    /// <summary>Sends it.</summary>
    /// <param name="mail">The mail.</param>
    /// <returns>A task that ends when the mail server has it.</returns>
    /// <exception cref="MailError">It was not sent.</exception>
    Task SendAsync(OutgoingMail mail);
}

/// <summary>What a mail with a link needs.</summary>
/// <param name="Sender">Sends it.</param>
/// <param name="AppUrl">The address of the app, which starts every link.</param>
internal sealed record ReadyMail(IMailSender Sender, string AppUrl);

/// <summary>The mail of the app, which can be off.</summary>
/// <param name="Ready">The sender, or null when mail is not set up.</param>
/// <param name="MissingKeys">The settings that keep it off.</param>
internal sealed record AppMail(ReadyMail? Ready, IReadOnlyList<string> MissingKeys)
{
    /// <summary>Makes the mail of the running server.</summary>
    /// <param name="config">The settings.</param>
    /// <returns>The mail over SMTP, or none.</returns>
    public static AppMail Of(MailConfig config) =>
        config.Setup is { } setup
            ? new AppMail(new ReadyMail(SmtpMailSender.Create(setup), setup.AppUrl), [])
            : new AppMail(null, config.MissingKeys);
}

/// <summary>The languages of a mail, which are those of the app.</summary>
internal enum MailLanguage
{
    En = 0,
    Uk = 1,
}
