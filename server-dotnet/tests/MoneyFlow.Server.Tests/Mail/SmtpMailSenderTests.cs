using System.Net;
using System.Text;
using System.Text.Json;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using MoneyFlow.Server.App;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Mail;

namespace MoneyFlow.Server.Tests.Mail;

public sealed class SmtpMailSenderTests
{
    private const string From = "Money Flow <zz-from@example.test>";

    private static readonly OutgoingMail Letter = new("zz@zz.test", "ZZ-subject", "ZZ-text\n\nЩе рядок");

    [Theory]
    [InlineData(465, SecureSocketOptions.SslOnConnect)]
    [InlineData(587, SecureSocketOptions.StartTls)]
    [InlineData(25, SecureSocketOptions.StartTls)]
    public void Never_Send_The_Password_In_Clear_Text_When_The_Port_Is_Any(int port, SecureSocketOptions encryption)
    {
        var plan = SmtpPlan.Of(Setup(port).Smtp);

        Assert.Equal(new SmtpPlan("smtp.example.test", port, encryption, TimeSpan.FromSeconds(10)), plan);
    }

    [Fact]
    public async Task Send_One_Plain_Text_Mail_When_The_Server_Takes_It()
    {
        var client = new RecordingClient(null);

        await new SmtpMailSender(() => client, Setup(465)).SendAsync(Letter);

        Assert.Equal(
            [
                "connect smtp.example.test:465 SslOnConnect",
                "sign in zz-mailer",
                "send \"Money Flow\" <zz-from@example.test> to zz@zz.test: ZZ-subject, text/plain",
                "quit",
            ],
            client.Calls
        );
        Assert.Equal(Letter.Text, client.Text);
        Assert.Equal(10_000, client.Timeout);
    }

    [Theory]
    [InlineData(SmtpErrorCode.RecipientNotAccepted, "EENVELOPE")]
    [InlineData(SmtpErrorCode.MessageNotAccepted, "EMESSAGE")]
    public async Task Keep_The_Code_And_Drop_The_Text_When_The_Server_Refuses(SmtpErrorCode refusal, string code)
    {
        var refused = new SmtpCommandException(refusal, SmtpStatusCode.MailboxUnavailable, "550 no mailbox zz@zz.test");
        var sender = new SmtpMailSender(() => new RecordingClient(refused), Setup(465));

        var error = await Assert.ThrowsAsync<MailError>(() => sender.SendAsync(Letter));

        Assert.Equal($"MailError {code}", LoggedError.Label(error));
        Assert.DoesNotContain("zz@zz.test", JsonSerializer.Serialize(LoggedError.Of(error)), StringComparison.Ordinal);
        Assert.DoesNotContain("zz@zz.test", error.ToString(), StringComparison.Ordinal);
    }

    private static MailSetup Setup(int port) =>
        new(new SmtpConfig("smtp.example.test", port, "zz-mailer", "ZZ-smtp-value"), From, "https://example.test");

    /// <summary>A client that writes down what it is asked and never opens a connection.</summary>
    private sealed class RecordingClient(Exception? failure) : SmtpClient
    {
        public List<string> Calls { get; } = [];

        public string? Text { get; private set; }

        public override Task ConnectAsync(
            string host,
            int port = 0,
            SecureSocketOptions options = SecureSocketOptions.Auto,
            CancellationToken cancellationToken = default
        )
        {
            Calls.Add($"connect {host}:{port} {options}");

            return Task.CompletedTask;
        }

        public override Task AuthenticateAsync(
            Encoding encoding,
            ICredentials credentials,
            CancellationToken cancellationToken = default
        )
        {
            Calls.Add($"sign in {((NetworkCredential)credentials).UserName}");

            return Task.CompletedTask;
        }

        public override Task<SendResult> SendAsync(
            FormatOptions options,
            ISendRequest request,
            CancellationToken cancellationToken = default
        )
        {
            if (failure is not null)
            {
                throw failure;
            }

            var message = request.Message;
            var body = Assert.IsType<TextPart>(message.Body);
            Text = body.Text;
            Calls.Add($"send {message.From} to {message.To}: {message.Subject}, {body.ContentType.MimeType}");

            return Task.FromResult(new SendResult(string.Empty, [], []));
        }

        public override Task DisconnectAsync(bool quit, CancellationToken cancellationToken = default)
        {
            Calls.Add("quit");

            return Task.CompletedTask;
        }
    }
}
