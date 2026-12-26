using MoneyFlow.Server.Http;
using MoneyFlow.Server.Mail;

namespace MoneyFlow.Server.Account;

/// <summary>The fields that the email and the reset routes share.</summary>
internal static class MailFields
{
    /// <summary>The length of a typed email or of a token.</summary>
    public static readonly TextLength Typed = new(0, 1000);

    /// <summary>Reads the language of a mail.</summary>
    /// <param name="fields">The body.</param>
    /// <returns>The language.</returns>
    /// <exception cref="ApiError">It is missing or another one.</exception>
    public static MailLanguage Language(BodyFields fields) =>
        fields.Text("language") switch
        {
            "en" => MailLanguage.En,
            "uk" => MailLanguage.Uk,
            _ => throw ApiError.WrongShape(),
        };
}
