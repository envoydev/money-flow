using MailKit.Security;
using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Mail;

/// <summary>How the mail server is reached.</summary>
/// <param name="Host">Its name.</param>
/// <param name="Port">Its port.</param>
/// <param name="Encryption">When the connection is encrypted; always before the password is sent.</param>
/// <param name="Limit">The time for the connection and for each answer.</param>
internal sealed record SmtpPlan(string Host, int Port, SecureSocketOptions Encryption, TimeSpan Limit)
{
    private const int EncryptedFromTheStart = 465;

    /// <summary>Plans the connection from the port.</summary>
    /// <param name="smtp">The settings.</param>
    /// <returns>The plan.</returns>
    public static SmtpPlan Of(SmtpConfig smtp) =>
        new(
            smtp.Host,
            smtp.Port,
            smtp.Port == EncryptedFromTheStart ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls,
            TimeSpan.FromSeconds(10)
        );
}
