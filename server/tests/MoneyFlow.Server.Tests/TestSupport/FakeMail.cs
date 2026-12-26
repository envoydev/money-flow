using System.Collections.Concurrent;
using MoneyFlow.Server.Mail;

namespace MoneyFlow.Server.Tests.TestSupport;

/// <summary>Keeps the mails in place of sending them, or fails as the real sender does.</summary>
internal sealed class FakeMail : IMailSender
{
    public const string AppUrl = "https://money.example.test:8443";

    private readonly ConcurrentQueue<OutgoingMail> _sent = new();

    /// <summary>The code to fail with, or null to send.</summary>
    public string? Failure { get; set; }

    /// <summary>What a sending waits for.</summary>
    public Task Held { get; set; } = Task.CompletedTask;

    public IReadOnlyList<OutgoingMail> Sent => [.. _sent];

    /// <summary>The mail setup of an app that uses it.</summary>
    public AppMail Setup => new(new ReadyMail(this, AppUrl), []);

    /// <inheritdoc />
    public async Task SendAsync(OutgoingMail mail)
    {
        await Held;
        if (Failure is { } code)
        {
            throw new MailError(code);
        }

        _sent.Enqueue(mail);
    }

    /// <summary>Finds the link of a mail.</summary>
    /// <param name="mail">The mail.</param>
    /// <returns>The link.</returns>
    public static Uri LinkIn(OutgoingMail mail) =>
        new(mail.Text.Split("\n\n").Single(part => part.StartsWith("https://", StringComparison.Ordinal)));

    /// <summary>Finds the token of a mail.</summary>
    /// <param name="mail">The mail.</param>
    /// <returns>The token.</returns>
    public static string TokenIn(OutgoingMail mail) => LinkIn(mail).Fragment[1..];
}
