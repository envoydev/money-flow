using System.Collections.Concurrent;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Mail;

namespace MoneyFlow.Server.Account;

/// <summary>
/// Sends the links that set a new password after the answer has gone, so the time of an answer tells nothing about an
/// email. The stop of the server waits for the mails that are on their way.
/// </summary>
/// <param name="log">The log.</param>
/// <param name="resets">The links.</param>
internal sealed class ResetMailer(ILogger<ResetMailer> log, ResetStore resets) : IAsyncDisposable
{
    private readonly ConcurrentDictionary<Task, bool> _running = new();

    /// <summary>Starts the work and does not wait for it.</summary>
    /// <param name="mail">Sends the mail.</param>
    /// <param name="typedEmail">The email as typed, with no outer white space.</param>
    /// <param name="language">The language of the mail.</param>
    public void Start(ReadyMail mail, string typedEmail, MailLanguage language)
    {
        var work = Task.Run(() => RunAsync(mail, typedEmail, language));
        _running[work] = true;
        _ = work.ContinueWith(
            done => _running.TryRemove(done, out _),
            CancellationToken.None,
            TaskContinuationOptions.ExecuteSynchronously,
            TaskScheduler.Default
        );
    }

    /// <inheritdoc />
    public async ValueTask DisposeAsync() => await Task.WhenAll(_running.Keys);

    private async Task RunAsync(ReadyMail mail, string typedEmail, MailLanguage language)
    {
        try
        {
            await SendLinkAsync(mail, typedEmail, language);
        }
#pragma warning disable CA1031 // The answer has gone, so the log is the only place for the failure.
        catch (Exception error)
#pragma warning restore CA1031
        {
            log.Fail("reset link failed", ("error", LoggedError.Label(error)));
        }
    }

    private async Task SendLinkAsync(ReadyMail mail, string typedEmail, MailLanguage language)
    {
        var reset = EmailAddress.IsValid(typedEmail)
            ? await resets.CreateAsync(typedEmail)
            : new NewReset(null, "unknown_email");
        if (!reset.IsMade)
        {
            log.Info("reset link refused", ("reason", reset.Refusal));

            return;
        }

        var (userId, email, token) = reset.Link;
        try
        {
            await mail.Sender.SendAsync(LinkMails.Reset(new LinkMail(email, language, mail.AppUrl, token)));
        }
        catch (MailError error)
        {
            // Else three failed mails would block the next link for 30 minutes.
            await resets.DeleteAsync(token);
            log.Warn("mail not sent", ("userId", userId), ("error", LoggedError.Label(error)));

            return;
        }

        log.Info("reset link sent", ("userId", userId));
    }
}
