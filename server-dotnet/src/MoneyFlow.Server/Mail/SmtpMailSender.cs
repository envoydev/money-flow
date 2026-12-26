using System.Net.Sockets;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Mail;

/// <summary>Sends each mail over a new SMTP connection.</summary>
/// <param name="connect">Makes a client.</param>
/// <param name="setup">The mail settings.</param>
internal sealed class SmtpMailSender(Func<ISmtpClient> connect, MailSetup setup) : IMailSender
{
    /// <summary>Makes a sender that uses the network.</summary>
    /// <param name="setup">The mail settings.</param>
    /// <returns>The sender.</returns>
    public static SmtpMailSender Create(MailSetup setup) => new(() => new SmtpClient(), setup);

    /// <inheritdoc />
    public async Task SendAsync(OutgoingMail mail)
    {
        try
        {
            await DeliverAsync(mail);
        }
#pragma warning disable CA1031 // Any error of the library can hold the address, so none of them goes on.
        catch (Exception error)
#pragma warning restore CA1031
        {
            throw new MailError(CodeOf(error));
        }
    }

    private async Task DeliverAsync(OutgoingMail mail)
    {
        var plan = SmtpPlan.Of(setup.Smtp);
        using var client = connect();
        using var message = new MimeMessage();
        message.From.Add(MailboxAddress.Parse(setup.From));
        message.To.Add(new MailboxAddress(null, mail.To));
        message.Subject = mail.Subject;
        message.Body = new TextPart("plain") { Text = mail.Text };
        client.Timeout = (int)plan.Limit.TotalMilliseconds;
        using (var limit = new CancellationTokenSource(plan.Limit))
        {
            await client.ConnectAsync(plan.Host, plan.Port, plan.Encryption, limit.Token);
        }

        await client.AuthenticateAsync(setup.Smtp.User, setup.Smtp.Password);
        await client.SendAsync(message);
        await client.DisconnectAsync(quit: true);
    }

    /// <summary>Names a failure with the codes that the log has had so far.</summary>
    private static string CodeOf(Exception error) =>
        error switch
        {
            OperationCanceledException or TimeoutException => "ETIMEDOUT",
            SocketException
            {
                SocketErrorCode: SocketError.HostNotFound or SocketError.TryAgain or SocketError.NoData
            } => "EDNS",
            System.Security.Authentication.AuthenticationException or MailKit.Security.AuthenticationException =>
                "EAUTH",
            SslHandshakeException or NotSupportedException => "ETLS",
            SmtpCommandException { ErrorCode: SmtpErrorCode.SenderNotAccepted or SmtpErrorCode.RecipientNotAccepted } =>
                "EENVELOPE",
            SmtpCommandException => "EMESSAGE",
            SmtpProtocolException => "ECONNECTION",
            SocketException or IOException => "ESOCKET",
            _ => "unknown",
        };
}
