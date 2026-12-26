using System.Text.Json.Serialization;
using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Mail;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Account;

/// <summary>The email of the user, to which a link for a new password can go.</summary>
/// <param name="log">The log.</param>
/// <param name="emails">The emails.</param>
/// <param name="current">Checks the current password.</param>
/// <param name="mail">The mail of the app.</param>
internal sealed class EmailRoutes(ILogger<EmailRoutes> log, EmailStore emails, CurrentPassword current, AppMail mail)
    : IRoutes
{
    private static readonly TextLength TypedPassword = new(1, Credentials.MaxPassword);

    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapRead("/api/account/email", async (SignedIn who) => ApiAnswer.Ok(await StateAsync(who.UserId)));
        routes.MapPut("/api/account/email", SaveAsync);
        routes.MapDelete("/api/account/email", RemoveAsync);
        routes.MapPost("/api/account/email/confirm", ConfirmAsync);
    }

    private async Task<IResult> SaveAsync(HttpContext context, SignedIn who, RequestInput input)
    {
        var fields = input.Fields("email", "currentPassword", "language");
        var email = WebText.Trim(fields.Text("email", MailFields.Typed));
        var password = fields.Text("currentPassword", TypedPassword);
        var language = MailFields.Language(fields);
        current.CountTry(context.Response, who.UserId);
        var ready = mail.Ready ?? throw AccountRefusals.EmailNotSetUp();
        if (!EmailAddress.IsValid(email))
        {
            throw ApiError.Invalid(Reason.EmailInvalid, "This is not an email.");
        }

        var checkedHash = await current.CheckAsync(who.UserId, password);
        var token = await emails.SaveAsync(who.UserId, checkedHash, email);
        log.Info("email saved", ("userId", who.UserId));
        var link = token is null
            ? "not_needed"
            : await SendLinkAsync(ready, who, new LinkMail(email, language, ready.AppUrl, token));

        return ApiAnswer.Ok(await StateAsync(who.UserId) with { Link = link });
    }

    private async Task<string> SendLinkAsync(ReadyMail ready, SignedIn who, LinkMail link)
    {
        try
        {
            await ready.Sender.SendAsync(LinkMails.Confirm(link));

            return "sent";
        }
        catch (MailError error)
        {
            log.Warn("mail not sent", ("userId", who.UserId), ("error", LoggedError.Label(error)));

            return "failed";
        }
    }

    private async Task<IResult> RemoveAsync(SignedIn who)
    {
        await emails.RemoveAsync(who.UserId);
        log.Info("email removed", ("userId", who.UserId));

        return ApiAnswer.NoContent();
    }

    private async Task<IResult> ConfirmAsync(SignedIn who, RequestInput input)
    {
        var token = input.Fields("token").Text("token", MailFields.Typed);
        if (!await emails.ConfirmAsync(who.UserId, token))
        {
            throw AccountRefusals.LinkInvalid();
        }

        log.Info("email confirmed", ("userId", who.UserId));

        return ApiAnswer.NoContent();
    }

    private async Task<EmailState> StateAsync(long userId)
    {
        var (confirmed, waiting) = await emails.ReadAsync(userId);

        return new EmailState(confirmed, waiting, new MailState(mail.Ready is not null, mail.MissingKeys));
    }

    private sealed record EmailState(string? Email, string? WaitingEmail, MailState Mail)
    {
        /// <summary>What became of the mail with the link; only the answer to a save has it.</summary>
        [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        public string? Link { get; init; }
    }

    private sealed record MailState(bool Ready, IReadOnlyList<string> MissingKeys);
}
