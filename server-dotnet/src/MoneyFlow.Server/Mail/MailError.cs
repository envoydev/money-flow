using MoneyFlow.Server.Logging;

namespace MoneyFlow.Server.Mail;

/// <summary>A mail was not sent. The library's own message can hold the address, so only a code goes on.</summary>
/// <param name="code">The kind of failure.</param>
internal sealed class MailError(string code) : Exception("the mail was not sent"), ICodedError
{
    /// <inheritdoc />
    public string Code { get; } = code;
}
