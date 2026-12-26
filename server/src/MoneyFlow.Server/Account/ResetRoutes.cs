using MoneyFlow.Server.Auth;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Logging;
using MoneyFlow.Server.Mail;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Account;

/// <summary>The two steps of a forgotten password, which need no login.</summary>
/// <param name="log">The log.</param>
/// <param name="resets">The links.</param>
/// <param name="mailer">Sends the links.</param>
/// <param name="passwords">Computes the hashes.</param>
/// <param name="limits">The counts of the tries.</param>
/// <param name="mail">The mail of the app.</param>
internal sealed class ResetRoutes(
    ILogger<ResetRoutes> log,
    ResetStore resets,
    ResetMailer mailer,
    PasswordWork passwords,
    PasswordLimits limits,
    AppMail mail
) : IRoutes
{
    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes)
    {
        routes.MapPost("/api/auth/password/forgot", AskForLink).AllowAnyone();
        routes.MapPost("/api/auth/password/reset", ResetAsync).AllowAnyone();
    }

    private IResult AskForLink(HttpContext context, RequestInput input)
    {
        var fields = input.Fields("email", "language");
        var email = WebText.Trim(fields.Text("email", MailFields.Typed));
        var language = MailFields.Language(fields);
        limits.Forgot.Count(context.Response, PasswordLimits.AddressOf(context));
        var ready = mail.Ready ?? throw AccountRefusals.EmailNotSetUp();
        mailer.Start(ready, email, language);

        return ApiAnswer.Accepted();
    }

    private async Task<IResult> ResetAsync(HttpContext context, RequestInput input)
    {
        var fields = input.Fields("token", "newPassword");
        var token = fields.Text("token", MailFields.Typed);
        var chosen = fields.Text("newPassword");
        limits.Reset.Count(context.Response, PasswordLimits.AddressOf(context));
        Credentials.CheckNewPassword(chosen);
        var userId = await resets.FindUserAsync(token) ?? throw AccountRefusals.LinkInvalid();
        if (!await resets.UseAsync(userId, token, await passwords.HashAsync(chosen)))
        {
            throw AccountRefusals.LinkInvalid();
        }

        log.Info("password reset", ("userId", userId));

        return ApiAnswer.NoContent();
    }
}
